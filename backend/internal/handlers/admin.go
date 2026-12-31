package handlers

import (
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/gofiber/fiber/v2"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/middleware"
	"github.com/vishwakarmaritu/marketplace/internal/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type ResolveDisputeRequest struct {
	Status        string `json:"status"`
	AdminResponse string `json:"admin_response"`
	CreateRefund  bool   `json:"create_refund"`
}

type UpdateUserRequest struct {
	Name     *string      `json:"name"`
	Role     *models.Role `json:"role"`
	IsActive *bool        `json:"is_active"`
}

var validDisputeStatuses = map[string]bool{
	"Open":         true,
	"Under Review": true,
	"Resolved":     true,
	"Rejected":     true,
}

func isValidRole(role models.Role) bool {
	switch role {
	case models.RoleBuyer, models.RoleSeller, models.RoleOperations, models.RoleAdmin:
		return true
	default:
		return false
	}
}

func GetAdminUsers(c *fiber.Ctx) error {
	page, limit, offset := parsePagination(c, 20, 100)
	roleFilter := strings.ToLower(strings.TrimSpace(c.Query("role")))
	searchQuery := strings.TrimSpace(c.Query("search"))
	isActiveRaw := strings.ToLower(strings.TrimSpace(c.Query("is_active")))

	query := database.DB.Model(&models.User{})
	if roleFilter != "" {
		if !isValidRole(models.Role(roleFilter)) {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error": "Invalid role filter. Allowed values: buyer, seller, operations, admin",
			})
		}
		query = query.Where("role = ?", roleFilter)
	}
	if searchQuery != "" {
		like := "%" + escapeLikePattern(searchQuery) + "%"
		query = query.Where(`name ILIKE ? ESCAPE '\' OR email ILIKE ? ESCAPE '\'`, like, like)
	}
	if isActiveRaw == "true" || isActiveRaw == "1" {
		query = query.Where("is_active = ?", true)
	} else if isActiveRaw == "false" || isActiveRaw == "0" {
		query = query.Where("is_active = ?", false)
	}

	var total int64
	if err := query.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count users"})
	}

	users := make([]models.User, 0)
	if err := query.Session(&gorm.Session{}).
		Order("created_at DESC, id DESC").
		Limit(limit).Offset(offset).
		Find(&users).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch users"})
	}

	items := make([]UserResponse, 0, len(users))
	for _, u := range users {
		items = append(items, toUserResponse(u))
	}

	return c.JSON(fiber.Map{
		"items": items,
		"total": total,
		"page":  page,
		"limit": limit,
	})
}

func UpdateAdminUser(c *fiber.Ctx) error {
	targetUserID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid user ID"})
	}

	adminID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req UpdateUserRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}

	if req.Name == nil && req.Role == nil && req.IsActive == nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "At least one field must be provided for update"})
	}

	updates := make(map[string]interface{})
	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Name cannot be empty"})
		}
		updates["name"] = name
	}

	if req.Role != nil {
		role := models.Role(strings.ToLower(strings.TrimSpace(string(*req.Role))))
		if !isValidRole(role) {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
				"error": "Invalid role. Allowed values: buyer, seller, operations, admin",
			})
		}
		if adminID == targetUserID && role != models.RoleAdmin {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Admins cannot demote their own account"})
		}
		updates["role"] = role
	}

	if req.IsActive != nil {
		if adminID == targetUserID && !*req.IsActive {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Admins cannot deactivate their own account"})
		}
		updates["is_active"] = *req.IsActive
	}

	var user models.User
	var revokeSessions bool
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&user, targetUserID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "User not found")
			}
			return err
		}
		if req.Role != nil && user.Role != updates["role"].(models.Role) {
			revokeSessions = true
		}
		if req.IsActive != nil && user.IsActive && !*req.IsActive {
			revokeSessions = true
		}
		if revokeSessions {
			updates["token_version"] = gorm.Expr("token_version + 1")
		}
		if err := tx.Model(&user).Updates(updates).Error; err != nil {
			return err
		}
		return tx.First(&user, targetUserID).Error
	})
	if err != nil {
		return respondHTTPError(c, err, "Failed to update user")
	}
	if revokeSessions {
		notificationHub.disconnectUser(targetUserID)
	}

	return c.JSON(fiber.Map{
		"message": "User updated successfully",
		"user":    toUserResponse(user),
	})
}

func GetAllDisputes(c *fiber.Ctx) error {
	page, limit, offset := parsePagination(c, 20, 100)
	statusFilter := strings.TrimSpace(c.Query("status"))
	if statusFilter != "" && !validDisputeStatuses[statusFilter] {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": "Invalid status filter. Allowed values: Open, Under Review, Resolved, Rejected",
		})
	}

	baseQuery := database.DB.Table("disputes").
		Joins("LEFT JOIN users ON users.id = disputes.buyer_id").
		Joins("LEFT JOIN orders ON orders.id = disputes.order_id").
		Where("disputes.deleted_at IS NULL")
	if statusFilter != "" {
		baseQuery = baseQuery.Where("disputes.status = ?", statusFilter)
	}
	if searchRaw := strings.TrimSpace(c.Query("search")); searchRaw != "" {
		like := "%" + escapeLikePattern(searchRaw) + "%"
		cleanedID := strings.TrimPrefix(searchRaw, "#")
		if parsedID, parseErr := strconv.ParseUint(cleanedID, 10, 64); parseErr == nil && parsedID > 0 {
			baseQuery = baseQuery.Where(`disputes.id = ? OR disputes.order_id = ? OR disputes.reason ILIKE ? ESCAPE '\' OR users.name ILIKE ? ESCAPE '\' OR users.email ILIKE ? ESCAPE '\'`, uint(parsedID), uint(parsedID), like, like, like)
		} else {
			baseQuery = baseQuery.Where(`disputes.reason ILIKE ? ESCAPE '\' OR users.name ILIKE ? ESCAPE '\' OR users.email ILIKE ? ESCAPE '\'`, like, like, like)
		}
	}

	var total int64
	if err := baseQuery.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count disputes"})
	}

	disputes := make([]DisputeSummary, 0)
	if err := baseQuery.Session(&gorm.Session{}).
		Select("disputes.id, disputes.order_id, disputes.buyer_id, COALESCE(users.name, 'Customer') AS buyer_name, COALESCE(orders.status, '') AS order_status, COALESCE(orders.total_amount, 0) AS order_total, disputes.reason, disputes.status, disputes.seller_response, disputes.admin_response, disputes.created_at, disputes.updated_at").
		Order("disputes.created_at DESC, disputes.id DESC").
		Limit(limit).Offset(offset).
		Scan(&disputes).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch disputes"})
	}

	return c.JSON(fiber.Map{
		"disputes": disputes,
		"total":    total,
		"page":     page,
		"limit":    limit,
	})
}

func AdminResolveDispute(c *fiber.Ctx) error {
	disputeID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid dispute ID"})
	}

	var req ResolveDisputeRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}

	status := strings.TrimSpace(req.Status)
	adminResponse := strings.TrimSpace(req.AdminResponse)
	if !validDisputeStatuses[status] {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": "Invalid dispute status. Allowed values: Open, Under Review, Resolved, Rejected",
		})
	}
	if (status == "Resolved" || status == "Rejected") && adminResponse == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": "admin_response is required when resolving or rejecting a dispute",
		})
	}

	var dispute models.Dispute
	var createdRefund *models.RefundRequest
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&dispute, disputeID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Dispute not found")
			}
			return err
		}

		if (dispute.Status == "Resolved" || dispute.Status == "Rejected") &&
			(status == "Open" || status == "Under Review") {
			return newHTTPError(fiber.StatusConflict, fmt.Sprintf("Cannot reopen a %s dispute back to %s", dispute.Status, status))
		}

		updates := map[string]interface{}{"status": status}
		if adminResponse != "" {
			updates["admin_response"] = adminResponse
			dispute.AdminResponse = adminResponse
		}
		dispute.Status = status
		if err := tx.Model(&dispute).Updates(updates).Error; err != nil {
			return err
		}

		if req.CreateRefund && status == "Resolved" {
			var order models.Order
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&order, dispute.OrderID).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return newHTTPError(fiber.StatusNotFound, "Associated order not found")
				}
				return err
			}
			if order.Status != "Delivered" {
				return newHTTPError(fiber.StatusBadRequest, fmt.Sprintf("Cannot create a refund request for an order in %q status (must be Delivered)", order.Status))
			}
			var existingCount int64
			if err := tx.Model(&models.RefundRequest{}).
				Where("order_id = ? AND status IN ?", order.ID, []string{"Requested", "Approved", "Processed"}).
				Count(&existingCount).Error; err != nil {
				return err
			}
			if existingCount > 0 {
				return newHTTPError(fiber.StatusConflict, "An active or completed refund request already exists for this order")
			}
			rf := models.RefundRequest{
				OrderID:   order.ID,
				BuyerID:   dispute.BuyerID,
				Type:      "refund",
				Amount:    order.TotalAmount,
				Reason:    fmt.Sprintf("Opened from Dispute #%d: %s", dispute.ID, dispute.Reason),
				Status:    "Requested",
				AdminNote: adminResponse,
			}
			if err := tx.Create(&rf).Error; err != nil {
				return err
			}
			createdRefund = &rf
		}
		return nil
	})
	if err != nil {
		return respondHTTPError(c, err, "Failed to update dispute")
	}

	go func(d models.Dispute, rf *models.RefundRequest) {
		body := fmt.Sprintf("Dispute #%d for Order #%d is now %s.", d.ID, d.OrderID, d.Status)
		if d.AdminResponse != "" {
			body += " Response: " + clipText(d.AdminResponse, 180)
		}
		if rf != nil {
			body += fmt.Sprintf(" Refund request #%d has been opened for review.", rf.ID)
		}
		notifyUsers(
			[]uint{d.BuyerID},
			"dispute.updated",
			fmt.Sprintf("Dispute #%d %s", d.ID, d.Status),
			body,
			fmt.Sprintf("/orders/%d", d.OrderID),
		)
	}(dispute, createdRefund)

	resp := fiber.Map{
		"message": "Dispute updated successfully",
		"dispute": dispute,
	}
	if createdRefund != nil {
		resp["refund"] = createdRefund
	}
	return c.JSON(resp)
}

func DeleteUser(c *fiber.Ctx) error {
	targetUserID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid user ID"})
	}

	adminID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}
	if adminID == targetUserID {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Admins cannot delete their own account"})
	}

	err = database.DB.Transaction(func(tx *gorm.DB) error {
		var user models.User
		if err := tx.First(&user, targetUserID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "User not found")
			}
			return err
		}

		if err := tx.Model(&user).Updates(map[string]interface{}{
			"is_active":     false,
			"token_version": gorm.Expr("token_version + 1"),
		}).Error; err != nil {
			return err
		}
		return tx.Delete(&user).Error
	})
	if err != nil {
		return respondHTTPError(c, err, "Failed to delete user")
	}
	notificationHub.disconnectUser(targetUserID)

	return c.JSON(fiber.Map{
		"message": "User successfully banned and deleted from the system",
	})
}
