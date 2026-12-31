package handlers

import (
	"errors"
	"strings"

	"github.com/gofiber/fiber/v2"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/middleware"
	"github.com/vishwakarmaritu/marketplace/internal/models"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type UpdateProfileRequest struct {
	Name string `json:"name"`
}

type ChangePasswordRequest struct {
	CurrentPassword string `json:"current_password"`
	NewPassword     string `json:"new_password"`
}

type AddressRequest struct {
	Label       string `json:"label"`
	FullAddress string `json:"full_address"`
	IsDefault   bool   `json:"is_default"`
}

type UpdateAddressRequest struct {
	Label       *string `json:"label"`
	FullAddress *string `json:"full_address"`
	IsDefault   *bool   `json:"is_default"`
}

func UpdateProfile(c *fiber.Ctx) error {
	userID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req UpdateProfileRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}

	name := strings.TrimSpace(req.Name)
	if name == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Name cannot be empty"})
	}
	if len(name) > 120 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Name must be 120 characters or fewer"})
	}

	var user models.User
	if err := database.DB.First(&user, userID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "User not found"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch user"})
	}

	user.Name = name
	if err := database.DB.Model(&user).Update("name", name).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to update profile"})
	}

	return c.JSON(fiber.Map{
		"message": "Profile updated successfully",
		"user":    toUserResponse(user),
	})
}

func ChangePassword(c *fiber.Ctx) error {
	userID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req ChangePasswordRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}
	if req.CurrentPassword == "" || req.NewPassword == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Current password and new password are required"})
	}
	if len(req.NewPassword) < 8 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "New password must be at least 8 characters long"})
	}
	if len(req.NewPassword) > maxPasswordBytes {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "New password must be 72 bytes or fewer"})
	}

	var user models.User
	if err := database.DB.First(&user, userID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "User not found"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch user"})
	}

	if err := bcrypt.CompareHashAndPassword([]byte(user.Password), []byte(req.CurrentPassword)); err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Current password is incorrect"})
	}

	hashed, err := bcrypt.GenerateFromPassword([]byte(req.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to hash new password"})
	}
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&user, userID).Error; err != nil {
			return err
		}
		newVersion := user.TokenVersion + 1
		if err := tx.Model(&user).Updates(map[string]interface{}{
			"password":      string(hashed),
			"token_version": newVersion,
		}).Error; err != nil {
			return err
		}
		user.TokenVersion = newVersion
		return nil
	})
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to update password"})
	}

	// Disconnect existing WebSocket sessions so revoked devices stop receiving real-time events.
	// The current browser tab automatically reconnects using the refreshed cookie issued below.
	notificationHub.disconnectUser(userID)

	// Re-issue a fresh session cookie with the incremented token version so this session stays valid
	// while revoking all previously issued tokens across other devices.
	if _, err := issueAuthCookie(c, user); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Password changed, but failed to refresh session"})
	}

	return c.JSON(fiber.Map{"message": "Password changed successfully. Other active sessions have been signed out."})
}

func GetAddresses(c *fiber.Ctx) error {
	userID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	addresses := make([]models.ShippingAddress, 0)
	if err := database.DB.Where("user_id = ?", userID).
		Order("is_default DESC, created_at DESC, id DESC").
		Find(&addresses).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch addresses"})
	}
	return c.JSON(fiber.Map{"addresses": addresses})
}

func CreateAddress(c *fiber.Ctx) error {
	userID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req AddressRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}

	label := strings.TrimSpace(req.Label)
	if label == "" {
		label = "Home"
	}
	if len(label) > 60 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Label must be 60 characters or fewer"})
	}
	fullAddr, addrErr := validateShippingAddress(req.FullAddress)
	if addrErr != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": addrErr.Error()})
	}

	var created models.ShippingAddress
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		var existingCount int64
		if err := tx.Model(&models.ShippingAddress{}).Where("user_id = ?", userID).Count(&existingCount).Error; err != nil {
			return err
		}
		isDefault := req.IsDefault || existingCount == 0
		if isDefault {
			if err := tx.Model(&models.ShippingAddress{}).Where("user_id = ?", userID).Update("is_default", false).Error; err != nil {
				return err
			}
		}
		created = models.ShippingAddress{
			UserID:      userID,
			Label:       label,
			FullAddress: fullAddr,
			IsDefault:   isDefault,
		}
		return tx.Create(&created).Error
	})
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to save address"})
	}

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"address": created})
}

func UpdateAddress(c *fiber.Ctx) error {
	addrID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid address ID"})
	}
	userID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req UpdateAddressRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}
	if req.Label == nil && req.FullAddress == nil && req.IsDefault == nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "At least one field must be provided"})
	}

	var addr models.ShippingAddress
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("id = ? AND user_id = ?", addrID, userID).First(&addr).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Address not found")
			}
			return err
		}
		if req.Label != nil {
			label := strings.TrimSpace(*req.Label)
			if label == "" || len(label) > 60 {
				return newHTTPError(fiber.StatusBadRequest, "Label must be between 1 and 60 characters")
			}
			addr.Label = label
		}
		if req.FullAddress != nil {
			fullAddr, addrErr := validateShippingAddress(*req.FullAddress)
			if addrErr != nil {
				return newHTTPError(fiber.StatusBadRequest, addrErr.Error())
			}
			addr.FullAddress = fullAddr
		}
		if req.IsDefault != nil {
			if *req.IsDefault {
				if err := tx.Model(&models.ShippingAddress{}).Where("user_id = ?", userID).Update("is_default", false).Error; err != nil {
					return err
				}
				addr.IsDefault = true
			} else if addr.IsDefault {
				var replacement models.ShippingAddress
				repErr := tx.Where("user_id = ? AND id <> ?", userID, addr.ID).
					Order("created_at DESC, id DESC").
					First(&replacement).Error
				if repErr == nil {
					if err := tx.Model(&replacement).Update("is_default", true).Error; err != nil {
						return err
					}
					addr.IsDefault = false
				} else if !errors.Is(repErr, gorm.ErrRecordNotFound) {
					return repErr
				}
				// If no other address exists, keep this address as default.
			}
		}
		return tx.Model(&addr).Updates(map[string]interface{}{
			"label":        addr.Label,
			"full_address": addr.FullAddress,
			"is_default":   addr.IsDefault,
		}).Error
	})
	if err != nil {
		return respondHTTPError(c, err, "Failed to update address")
	}
	return c.JSON(fiber.Map{"address": addr})
}

func DeleteAddress(c *fiber.Ctx) error {
	addrID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid address ID"})
	}
	userID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	err = database.DB.Transaction(func(tx *gorm.DB) error {
		var addr models.ShippingAddress
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND user_id = ?", addrID, userID).
			First(&addr).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Address not found")
			}
			return err
		}
		wasDefault := addr.IsDefault
		if err := tx.Delete(&addr).Error; err != nil {
			return err
		}
		if wasDefault {
			var replacement models.ShippingAddress
			repErr := tx.Where("user_id = ?", userID).
				Order("created_at DESC, id DESC").
				First(&replacement).Error
			if repErr == nil {
				if err := tx.Model(&replacement).Update("is_default", true).Error; err != nil {
					return err
				}
			} else if !errors.Is(repErr, gorm.ErrRecordNotFound) {
				return repErr
			}
		}
		return nil
	})
	if err != nil {
		return respondHTTPError(c, err, "Failed to delete address")
	}
	return c.JSON(fiber.Map{"message": "Address deleted"})
}
