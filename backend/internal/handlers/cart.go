package handlers

import (
	"errors"
	"fmt"

	"github.com/gofiber/fiber/v2"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/middleware"
	"github.com/vishwakarmaritu/marketplace/internal/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type CartRequest struct {
	ProductID uint `json:"product_id"`
	Quantity  int  `json:"quantity"`
}

type UpdateCartItemRequest struct {
	Quantity int `json:"quantity"`
}

type CartProductResponse struct {
	models.Product
	SellerName string `json:"seller_name,omitempty"`
}

type CartItemResponse struct {
	ID        uint                `json:"id"`
	CartID    uint                `json:"cart_id"`
	ProductID uint                `json:"product_id"`
	Product   CartProductResponse `json:"product"`
	Quantity  int                 `json:"quantity"`
	Available bool                `json:"available"`
}

func isProductAvailable(product models.Product) bool {
	return product.ID != 0 && !product.DeletedAt.Valid
}

func buildCartPayload(buyerID uint) (fiber.Map, error) {
	var cart models.Cart
	err := database.DB.
		Preload("Items.Product", func(tx *gorm.DB) *gorm.DB {
			return tx.Unscoped()
		}).
		Where("user_id = ?", buyerID).
		First(&cart).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return fiber.Map{
				"cart_id":               nil,
				"items":                 []CartItemResponse{},
				"total_price":           0,
				"has_unavailable_items": false,
			}, nil
		}
		return nil, err
	}

	sellerIDs := make([]uint, 0, len(cart.Items))
	for _, item := range cart.Items {
		if item.Product.SellerID > 0 {
			sellerIDs = append(sellerIDs, item.Product.SellerID)
		}
	}
	sellerNames := loadSellerNames(sellerIDs)

	responseItems := make([]CartItemResponse, 0, len(cart.Items))
	var totalPrice float64
	hasUnavailable := false
	for _, item := range cart.Items {
		available := isProductAvailable(item.Product)
		if available {
			totalPrice += float64(item.Quantity) * item.Product.Price
		} else {
			hasUnavailable = true
		}
		responseItems = append(responseItems, CartItemResponse{
			ID:        item.ID,
			CartID:    item.CartID,
			ProductID: item.ProductID,
			Product: CartProductResponse{
				Product:    item.Product,
				SellerName: sellerNames[item.Product.SellerID],
			},
			Quantity:  item.Quantity,
			Available: available,
		})
	}

	return fiber.Map{
		"cart_id":               cart.ID,
		"items":                 responseItems,
		"total_price":           roundMoney(totalPrice),
		"has_unavailable_items": hasUnavailable,
	}, nil
}

func AddToCart(c *fiber.Ctx) error {
	buyerID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req CartRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}

	if req.ProductID == 0 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Valid product_id is required"})
	}
	if req.Quantity <= 0 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Quantity must be greater than 0"})
	}
	if req.Quantity > maxCartQty {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": fmt.Sprintf("Quantity cannot exceed %d per request", maxCartQty)})
	}

	var savedItem models.CartItem
	for attempt := 0; attempt < 2; attempt++ {
		err = database.DB.Transaction(func(tx *gorm.DB) error {
			var product models.Product
			if err := tx.First(&product, req.ProductID).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return newHTTPError(fiber.StatusNotFound, "Product not found")
				}
				return err
			}

			var cart models.Cart
			if err := tx.FirstOrCreate(&cart, models.Cart{UserID: buyerID}).Error; err != nil {
				return err
			}

			var cartItem models.CartItem
			findErr := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
				Where("cart_id = ? AND product_id = ?", cart.ID, req.ProductID).
				First(&cartItem).Error
			if errors.Is(findErr, gorm.ErrRecordNotFound) {
				if req.Quantity > product.Stock {
					return newHTTPError(fiber.StatusConflict, fmt.Sprintf("Only %d unit(s) available in stock", product.Stock))
				}
				cartItem = models.CartItem{
					CartID:    cart.ID,
					ProductID: req.ProductID,
					Quantity:  req.Quantity,
				}
				if err := tx.Create(&cartItem).Error; err != nil {
					return err
				}
				savedItem = cartItem
				return nil
			}
			if findErr != nil {
				return findErr
			}

			if cartItem.Quantity > maxCartQty-req.Quantity {
				return newHTTPError(fiber.StatusBadRequest, fmt.Sprintf("Cart quantity cannot exceed %d units per item", maxCartQty))
			}
			newQty := cartItem.Quantity + req.Quantity
			if newQty > product.Stock {
				return newHTTPError(fiber.StatusConflict, fmt.Sprintf("Only %d unit(s) available in stock (you already have %d in cart)", product.Stock, cartItem.Quantity))
			}
			if err := tx.Model(&cartItem).Update("quantity", newQty).Error; err != nil {
				return err
			}
			cartItem.Quantity = newQty
			savedItem = cartItem
			return nil
		})
		if !isUniqueViolation(err) || attempt == 1 {
			break
		}
	}
	if err != nil {
		return respondHTTPError(c, err, "Failed to update cart")
	}

	return c.JSON(fiber.Map{
		"message": "Item successfully added to cart",
		"item":    savedItem,
	})
}

func GetCart(c *fiber.Ctx) error {
	buyerID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	payload, err := buildCartPayload(buyerID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch cart"})
	}
	return c.JSON(payload)
}

func UpdateCartItem(c *fiber.Ctx) error {
	itemID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid cart item ID"})
	}

	buyerID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req UpdateCartItemRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}
	if req.Quantity <= 0 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Quantity must be greater than 0"})
	}
	if req.Quantity > maxCartQty {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": fmt.Sprintf("Quantity cannot exceed %d per item", maxCartQty)})
	}

	err = database.DB.Transaction(func(tx *gorm.DB) error {
		var cart models.Cart
		if err := tx.Where("user_id = ?", buyerID).First(&cart).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Cart item not found")
			}
			return err
		}

		var cartItem models.CartItem
		if err := tx.Where("id = ? AND cart_id = ?", itemID, cart.ID).First(&cartItem).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Cart item not found")
			}
			return err
		}

		var product models.Product
		if err := tx.First(&product, cartItem.ProductID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Product no longer exists")
			}
			return err
		}

		if req.Quantity > product.Stock {
			return newHTTPError(fiber.StatusConflict, fmt.Sprintf("Only %d unit(s) available in stock", product.Stock))
		}

		cartItem.Quantity = req.Quantity
		return tx.Save(&cartItem).Error
	})
	if err != nil {
		return respondHTTPError(c, err, "Failed to update cart item")
	}

	payload, err := buildCartPayload(buyerID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch updated cart"})
	}
	return c.JSON(payload)
}

func RemoveCartItem(c *fiber.Ctx) error {
	itemID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid cart item ID"})
	}

	buyerID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var cart models.Cart
	if err := database.DB.Where("user_id = ?", buyerID).First(&cart).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Cart item not found"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch cart"})
	}

	res := database.DB.Unscoped().Where("id = ? AND cart_id = ?", itemID, cart.ID).Delete(&models.CartItem{})
	if res.Error != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to remove cart item"})
	}
	if res.RowsAffected == 0 {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Cart item not found"})
	}

	payload, err := buildCartPayload(buyerID)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch updated cart"})
	}
	return c.JSON(payload)
}

func ClearCart(c *fiber.Ctx) error {
	buyerID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var cart models.Cart
	if err := database.DB.Where("user_id = ?", buyerID).First(&cart).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.JSON(fiber.Map{
				"message":               "Cart cleared",
				"cart_id":               nil,
				"items":                 []CartItemResponse{},
				"total_price":           0,
				"has_unavailable_items": false,
			})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch cart"})
	}

	if err := database.DB.Unscoped().Where("cart_id = ?", cart.ID).Delete(&models.CartItem{}).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to clear cart"})
	}

	return c.JSON(fiber.Map{
		"message":               "Cart cleared",
		"cart_id":               cart.ID,
		"items":                 []CartItemResponse{},
		"total_price":           0,
		"has_unavailable_items": false,
	})
}
