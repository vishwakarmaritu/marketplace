package handlers

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/middleware"
	"github.com/vishwakarmaritu/marketplace/internal/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type WishlistRequest struct {
	ProductID uint `json:"product_id"`
}

type WishlistItemResponse struct {
	ID        uint               `json:"id"`
	ProductID uint               `json:"product_id"`
	CreatedAt time.Time          `json:"created_at"`
	Available bool               `json:"available"`
	Product   ProductWithSummary `json:"product"`
}

func buildWishlistPayload(userID uint) (fiber.Map, error) {
	items := make([]models.WishlistItem, 0)
	if err := database.DB.
		Preload("Product", func(tx *gorm.DB) *gorm.DB {
			return tx.Unscoped()
		}).
		Where("user_id = ?", userID).
		Order("created_at DESC, id DESC").
		Find(&items).Error; err != nil {
		return nil, err
	}

	productIDs := make([]uint, 0, len(items))
	sellerIDs := make([]uint, 0, len(items))
	for _, item := range items {
		if item.Product.ID > 0 {
			productIDs = append(productIDs, item.Product.ID)
			sellerIDs = append(sellerIDs, item.Product.SellerID)
		}
	}

	summaries, err := loadRatingSummaries(productIDs)
	if err != nil {
		return nil, err
	}
	sellerNames := loadSellerNames(sellerIDs)

	out := make([]WishlistItemResponse, 0, len(items))
	savedIDs := make([]uint, 0, len(items))
	for _, item := range items {
		available := isProductAvailable(item.Product)
		s := summaries[item.Product.ID]
		out = append(out, WishlistItemResponse{
			ID:        item.ID,
			ProductID: item.ProductID,
			CreatedAt: item.CreatedAt,
			Available: available,
			Product: ProductWithSummary{
				Product:       item.Product,
				AverageRating: s.AverageRating,
				ReviewCount:   s.ReviewCount,
				SellerName:    sellerNames[item.Product.SellerID],
			},
		})
		if available {
			savedIDs = append(savedIDs, item.ProductID)
		}
	}

	var user models.User
	_ = database.DB.Select("wishlist_share_token").First(&user, userID).Error

	return fiber.Map{
		"items":       out,
		"product_ids": savedIDs,
		"count":       len(out),
		"share_token": user.WishlistShareToken,
	}, nil
}

func GetWishlist(c *fiber.Ctx) error {
	userID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	payload, err := buildWishlistPayload(userID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch wishlist"})
	}
	return c.JSON(payload)
}

func AddToWishlist(c *fiber.Ctx) error {
	userID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req WishlistRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}
	if req.ProductID == 0 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Valid product_id is required"})
	}

	var product models.Product
	if err := database.DB.First(&product, req.ProductID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Product not found"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to verify product"})
	}

	var existing models.WishlistItem
	findErr := database.DB.Where("user_id = ? AND product_id = ?", userID, req.ProductID).First(&existing).Error
	if findErr == nil {
		payload, err := buildWishlistPayload(userID)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to load wishlist"})
		}
		payload["message"] = "Item is already in your wishlist"
		return c.JSON(payload)
	}
	if !errors.Is(findErr, gorm.ErrRecordNotFound) {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to check wishlist"})
	}

	entry := models.WishlistItem{
		UserID:    userID,
		ProductID: req.ProductID,
	}
	if err := database.DB.Create(&entry).Error; err != nil && !isUniqueViolation(err) {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to add item to wishlist"})
	}

	payload, err := buildWishlistPayload(userID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to load wishlist"})
	}
	payload["message"] = "Item added to wishlist"
	return c.Status(fiber.StatusCreated).JSON(payload)
}

func RemoveFromWishlist(c *fiber.Ctx) error {
	productID, err := parsePositiveUintParam(c, "productId")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid product ID"})
	}

	userID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	// Hard-delete so the buyer can save the same product again without hitting idx_wishlist_user_product.
	res := database.DB.Unscoped().
		Where("user_id = ? AND product_id = ?", userID, productID).
		Delete(&models.WishlistItem{})
	if res.Error != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to remove item from wishlist"})
	}
	if res.RowsAffected == 0 {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Item not found in wishlist"})
	}

	payload, err := buildWishlistPayload(userID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to load wishlist"})
	}
	payload["message"] = "Item removed from wishlist"
	return c.JSON(payload)
}

func MoveWishlistToCart(c *fiber.Ctx) error {
	productID, err := parsePositiveUintParam(c, "productId")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid product ID"})
	}

	userID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	for attempt := 0; attempt < 2; attempt++ {
		err = database.DB.Transaction(func(tx *gorm.DB) error {
			var entry models.WishlistItem
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
				Where("user_id = ? AND product_id = ?", userID, productID).
				First(&entry).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return newHTTPError(fiber.StatusNotFound, "Item not found in wishlist")
				}
				return err
			}

			var product models.Product
			if err := tx.First(&product, productID).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return newHTTPError(fiber.StatusNotFound, "Product is no longer available")
				}
				return err
			}
			if product.Stock <= 0 {
				return newHTTPError(fiber.StatusConflict, fmt.Sprintf("%q is currently out of stock", product.Title))
			}

			var cart models.Cart
			if err := tx.FirstOrCreate(&cart, models.Cart{UserID: userID}).Error; err != nil {
				return err
			}

			var cartItem models.CartItem
			findErr := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
				Where("cart_id = ? AND product_id = ?", cart.ID, productID).
				First(&cartItem).Error
			if errors.Is(findErr, gorm.ErrRecordNotFound) {
				cartItem = models.CartItem{
					CartID:    cart.ID,
					ProductID: productID,
					Quantity:  1,
				}
				if err := tx.Create(&cartItem).Error; err != nil {
					return err
				}
			} else if findErr != nil {
				return findErr
			} else {
				if cartItem.Quantity >= maxCartQty {
					return newHTTPError(fiber.StatusBadRequest, fmt.Sprintf("Cart quantity cannot exceed %d units per item", maxCartQty))
				}
				newQty := cartItem.Quantity + 1
				if newQty > product.Stock {
					return newHTTPError(fiber.StatusConflict, fmt.Sprintf("Only %d unit(s) available in stock (you already have %d in cart)", product.Stock, cartItem.Quantity))
				}
				if err := tx.Model(&cartItem).Update("quantity", newQty).Error; err != nil {
					return err
				}
			}

			return tx.Unscoped().Delete(&entry).Error
		})
		if !isUniqueViolation(err) || attempt == 1 {
			break
		}
	}
	if err != nil {
		return respondHTTPError(c, err, "Failed to move item to cart")
	}

	payload, err := buildWishlistPayload(userID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to load updated wishlist"})
	}
	payload["message"] = "Item moved to cart"
	return c.JSON(payload)
}

func generateShareToken() (string, error) {
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func ShareWishlist(c *fiber.Ctx) error {
	userID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var user models.User
	if err := database.DB.Select("id, wishlist_share_token").First(&user, userID).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to load account"})
	}
	token := strings.TrimSpace(user.WishlistShareToken)
	if token == "" {
		generated, genErr := generateShareToken()
		if genErr != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to generate share token"})
		}
		if err := database.DB.Model(&models.User{}).Where("id = ?", userID).Update("wishlist_share_token", generated).Error; err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to save share token"})
		}
		token = generated
	}
	return c.JSON(fiber.Map{
		"share_token": token,
		"share_path":  "/wishlist/shared/" + token,
	})
}

func RevokeWishlistShare(c *fiber.Ctx) error {
	userID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}
	if err := database.DB.Model(&models.User{}).Where("id = ?", userID).Update("wishlist_share_token", "").Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to revoke share link"})
	}
	return c.JSON(fiber.Map{"message": "Share link disabled"})
}

func GetSharedWishlist(c *fiber.Ctx) error {
	token := strings.TrimSpace(c.Params("token"))
	if len(token) < 16 {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Shared wishlist not found"})
	}

	var owner models.User
	if err := database.DB.Select("id, name, is_active").Where("wishlist_share_token = ?", token).First(&owner).Error; err != nil || !owner.IsActive {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Shared wishlist not found or link disabled"})
	}

	payload, err := buildWishlistPayload(owner.ID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to load shared wishlist"})
	}
	firstName := strings.Fields(owner.Name)
	displayName := "A shopper"
	if len(firstName) > 0 {
		displayName = firstName[0]
	}

	rawItems, _ := payload["items"].([]WishlistItemResponse)
	publicItems := make([]WishlistItemResponse, 0, len(rawItems))
	for _, item := range rawItems {
		if item.Available {
			publicItems = append(publicItems, item)
		}
	}
	return c.JSON(fiber.Map{
		"owner_name": displayName,
		"items":      publicItems,
		"count":      len(publicItems),
	})
}
