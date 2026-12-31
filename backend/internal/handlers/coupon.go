package handlers

import (
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/middleware"
	"github.com/vishwakarmaritu/marketplace/internal/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type CouponRequest struct {
	Code           string    `json:"code"`
	DiscountType   string    `json:"discount_type"`
	Discount       float64   `json:"discount"`
	ExpiryDate     time.Time `json:"expiry_date"`
	MinOrderAmount float64   `json:"min_order_amount"`
	UsageLimit     *int      `json:"usage_limit"`
}

type UpdateCouponRequest struct {
	DiscountType    *string    `json:"discount_type"`
	Discount        *float64   `json:"discount"`
	ExpiryDate      *time.Time `json:"expiry_date"`
	IsActive        *bool      `json:"is_active"`
	MinOrderAmount  *float64   `json:"min_order_amount"`
	UsageLimit      *int       `json:"usage_limit"`
	ClearUsageLimit *bool      `json:"clear_usage_limit"`
}

type AvailableCouponResponse struct {
	Code           string    `json:"code"`
	DiscountType   string    `json:"discount_type"`
	Discount       float64   `json:"discount"`
	SellerID       *uint     `json:"seller_id"`
	SellerName     string    `json:"seller_name,omitempty"`
	MinOrderAmount float64   `json:"min_order_amount"`
	ExpiryDate     time.Time `json:"expiry_date"`
	RemainingUses  *int      `json:"remaining_uses,omitempty"`
}

func normalizeDiscountType(raw string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "percent":
		return "percent", true
	case "fixed":
		return "fixed", true
	default:
		return "", false
	}
}

func computeCouponDiscount(discountType string, discount float64, eligibleSubtotal float64) float64 {
	if discountType == "fixed" {
		return roundMoney(math.Min(eligibleSubtotal, discount))
	}
	return roundMoney((eligibleSubtotal * discount) / 100)
}

type ValidateCouponRequest struct {
	CouponCode string `json:"coupon_code"`
}

type cartLine struct {
	ProductID uint
	SellerID  uint
	Price     float64
	Quantity  int
}

type couponEvaluation struct {
	Coupon           *models.Coupon
	Subtotal         float64
	EligibleSubtotal float64
	DiscountAmount   float64
	FinalTotal       float64
}

func evaluateCouponForCart(tx *gorm.DB, rawCode string, lines []cartLine, now time.Time, lockRow bool) (*couponEvaluation, error) {
	var totalSubtotal float64
	for _, line := range lines {
		totalSubtotal += float64(line.Quantity) * line.Price
	}
	totalSubtotal = roundMoney(totalSubtotal)

	code := strings.ToUpper(strings.TrimSpace(rawCode))
	if code == "" {
		return nil, newHTTPError(fiber.StatusBadRequest, "Coupon code is required")
	}

	query := tx.Where("code = ? AND is_active = ?", code, true)
	if lockRow {
		query = query.Clauses(clause.Locking{Strength: "UPDATE"})
	}

	var coupon models.Coupon
	if err := query.First(&coupon).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, newHTTPError(fiber.StatusBadRequest, "Invalid coupon code")
		}
		return nil, err
	}

	if !coupon.ExpiryDate.After(now) {
		return nil, newHTTPError(fiber.StatusBadRequest, "Coupon has expired")
	}
	discountType, ok := normalizeDiscountType(coupon.DiscountType)
	if !ok {
		return nil, newHTTPError(fiber.StatusBadRequest, "Coupon discount type configuration is invalid")
	}
	if !isFinite(coupon.Discount) || coupon.Discount <= 0 || (discountType == "percent" && coupon.Discount > 100) {
		return nil, newHTTPError(fiber.StatusBadRequest, "Coupon discount configuration is invalid")
	}
	if coupon.UsageLimit != nil && coupon.UsedCount >= *coupon.UsageLimit {
		return nil, newHTTPError(fiber.StatusBadRequest, "Coupon usage limit has been reached")
	}

	// Seller-scoped coupons apply strictly to that seller's items; nil SellerID means platform-wide admin coupon.
	var eligibleSubtotal float64
	for _, line := range lines {
		if coupon.SellerID == nil || line.SellerID == *coupon.SellerID {
			eligibleSubtotal += float64(line.Quantity) * line.Price
		}
	}
	eligibleSubtotal = roundMoney(eligibleSubtotal)

	if eligibleSubtotal <= 0 {
		return nil, newHTTPError(fiber.StatusBadRequest, "Coupon does not apply to any items in your cart")
	}
	if coupon.MinOrderAmount > 0 && eligibleSubtotal < coupon.MinOrderAmount {
		return nil, newHTTPError(
			fiber.StatusBadRequest,
			fmt.Sprintf("Minimum eligible order amount of %.2f is required for this coupon", coupon.MinOrderAmount),
		)
	}

	discountAmount := computeCouponDiscount(discountType, coupon.Discount, eligibleSubtotal)
	finalTotal := math.Max(0, roundMoney(totalSubtotal-discountAmount))

	return &couponEvaluation{
		Coupon:           &coupon,
		Subtotal:         totalSubtotal,
		EligibleSubtotal: eligibleSubtotal,
		DiscountAmount:   discountAmount,
		FinalTotal:       finalTotal,
	}, nil
}

func CreateCoupon(c *fiber.Ctx) error {
	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req CouponRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": "Invalid request body. Ensure expiry_date is in ISO-8601 format.",
		})
	}

	code := strings.ToUpper(strings.TrimSpace(req.Code))
	if code == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Coupon code is required"})
	}
	discountType, ok := normalizeDiscountType(req.DiscountType)
	if !ok {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid discount_type. Allowed: percent, fixed"})
	}
	if !isFinite(req.Discount) || roundMoney(req.Discount) <= 0 || (discountType == "percent" && roundMoney(req.Discount) > 100) {
		msg := "Discount must be greater than 0 and at most 100"
		if discountType == "fixed" {
			msg = "Fixed discount must be greater than 0"
		}
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": msg})
	}
	if req.ExpiryDate.IsZero() || !req.ExpiryDate.After(time.Now()) {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "expiry_date must be a future ISO-8601 timestamp"})
	}
	if !isFinite(req.MinOrderAmount) || req.MinOrderAmount < 0 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "min_order_amount cannot be negative"})
	}
	if req.UsageLimit != nil && *req.UsageLimit <= 0 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "usage_limit must be greater than 0"})
	}

	var sellerID *uint
	if userRole == models.RoleSeller {
		id := userID
		sellerID = &id
	}

	coupon := models.Coupon{
		Code:           code,
		DiscountType:   discountType,
		Discount:       roundMoney(req.Discount),
		ExpiryDate:     req.ExpiryDate,
		IsActive:       true,
		SellerID:       sellerID,
		MinOrderAmount: roundMoney(req.MinOrderAmount),
		UsageLimit:     req.UsageLimit,
		UsedCount:      0,
	}

	if err := database.DB.Create(&coupon).Error; err != nil {
		if isUniqueViolation(err) {
			return c.Status(fiber.StatusConflict).JSON(fiber.Map{"error": "Coupon code already exists"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to create coupon"})
	}

	return c.Status(fiber.StatusCreated).JSON(coupon)
}

func GetCoupons(c *fiber.Ctx) error {
	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	coupons := make([]models.Coupon, 0)
	query := database.DB.Model(&models.Coupon{})
	if userRole == models.RoleSeller {
		query = query.Where("seller_id = ?", userID)
	}

	if err := query.Order("created_at DESC, id DESC").Find(&coupons).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch coupons"})
	}

	return c.JSON(fiber.Map{"coupons": coupons})
}

func UpdateCoupon(c *fiber.Ctx) error {
	couponID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid coupon ID"})
	}

	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req UpdateCouponRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}

	if req.DiscountType == nil && req.Discount == nil && req.ExpiryDate == nil && req.IsActive == nil &&
		req.MinOrderAmount == nil && req.UsageLimit == nil && req.ClearUsageLimit == nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "At least one field must be provided for update"})
	}

	var coupon models.Coupon
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&coupon, couponID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Coupon not found")
			}
			return err
		}

		if userRole != models.RoleAdmin && (coupon.SellerID == nil || *coupon.SellerID != userID) {
			return newHTTPError(fiber.StatusForbidden, "Forbidden: You can only manage your own coupons")
		}

		updates := make(map[string]interface{})
		effectiveType, _ := normalizeDiscountType(coupon.DiscountType)
		if req.DiscountType != nil {
			dt, valid := normalizeDiscountType(*req.DiscountType)
			if !valid {
				return newHTTPError(fiber.StatusBadRequest, "Invalid discount_type. Allowed: percent, fixed")
			}
			effectiveType = dt
			updates["discount_type"] = dt
		}
		if req.Discount != nil {
			rounded := roundMoney(*req.Discount)
			if !isFinite(*req.Discount) || rounded <= 0 || (effectiveType == "percent" && rounded > 100) {
				return newHTTPError(fiber.StatusBadRequest, "Discount value is invalid for the selected discount_type")
			}
			updates["discount"] = rounded
		} else if effectiveType == "percent" && coupon.Discount > 100 {
			return newHTTPError(fiber.StatusBadRequest, "Discount must be at most 100 when switching to percent")
		}
		if req.ExpiryDate != nil {
			if req.ExpiryDate.IsZero() || !req.ExpiryDate.After(time.Now()) {
				return newHTTPError(fiber.StatusBadRequest, "expiry_date must be a future ISO-8601 timestamp")
			}
			updates["expiry_date"] = *req.ExpiryDate
		}
		if req.MinOrderAmount != nil {
			if !isFinite(*req.MinOrderAmount) || *req.MinOrderAmount < 0 {
				return newHTTPError(fiber.StatusBadRequest, "min_order_amount cannot be negative")
			}
			updates["min_order_amount"] = roundMoney(*req.MinOrderAmount)
		}
		if req.ClearUsageLimit != nil && *req.ClearUsageLimit {
			updates["usage_limit"] = nil
		} else if req.UsageLimit != nil {
			if *req.UsageLimit <= 0 {
				return newHTTPError(fiber.StatusBadRequest, "usage_limit must be greater than 0")
			}
			if *req.UsageLimit < coupon.UsedCount {
				return newHTTPError(
					fiber.StatusBadRequest,
					fmt.Sprintf("usage_limit cannot be lower than current used_count (%d)", coupon.UsedCount),
				)
			}
			limit := *req.UsageLimit
			updates["usage_limit"] = limit
		}
		if req.IsActive != nil {
			updates["is_active"] = *req.IsActive
		}

		if err := tx.Model(&coupon).Updates(updates).Error; err != nil {
			return err
		}
		return tx.First(&coupon, couponID).Error
	})
	if err != nil {
		return respondHTTPError(c, err, "Failed to update coupon")
	}

	return c.JSON(coupon)
}

func DeleteCoupon(c *fiber.Ctx) error {
	couponID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid coupon ID"})
	}

	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var coupon models.Coupon
	if err := database.DB.First(&coupon, couponID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Coupon not found"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch coupon"})
	}

	if userRole != models.RoleAdmin && (coupon.SellerID == nil || *coupon.SellerID != userID) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Forbidden: You can only delete your own coupons"})
	}

	if err := database.DB.Delete(&coupon).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to delete coupon"})
	}

	return c.JSON(fiber.Map{"message": "Coupon deleted successfully"})
}

func ValidateCoupon(c *fiber.Ctx) error {
	buyerID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req ValidateCouponRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}

	var cart models.Cart
	err = database.DB.
		Preload("Items.Product", func(tx *gorm.DB) *gorm.DB {
			return tx.Unscoped()
		}).
		Where("user_id = ?", buyerID).
		First(&cart).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Cannot validate coupon: Cart is empty"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch cart"})
	}
	if len(cart.Items) == 0 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Cannot validate coupon: Cart is empty"})
	}

	lines := make([]cartLine, 0, len(cart.Items))
	for _, item := range cart.Items {
		if !isProductAvailable(item.Product) {
			return c.Status(fiber.StatusConflict).JSON(fiber.Map{
				"error": "One or more products in your cart are no longer available. Remove them before applying a coupon.",
			})
		}
		lines = append(lines, cartLine{
			ProductID: item.ProductID,
			SellerID:  item.Product.SellerID,
			Price:     item.Product.Price,
			Quantity:  item.Quantity,
		})
	}

	eval, err := evaluateCouponForCart(database.DB, req.CouponCode, lines, time.Now(), false)
	if err != nil {
		return respondHTTPError(c, err, "Failed to validate coupon")
	}

	discountType, _ := normalizeDiscountType(eval.Coupon.DiscountType)
	sellerName := ""
	if eval.Coupon.SellerID != nil {
		sellerName = loadSellerNames([]uint{*eval.Coupon.SellerID})[*eval.Coupon.SellerID]
	}
	return c.JSON(fiber.Map{
		"valid":             true,
		"code":              eval.Coupon.Code,
		"discount_type":     discountType,
		"discount_percent":  eval.Coupon.Discount,
		"discount_value":    eval.Coupon.Discount,
		"seller_id":         eval.Coupon.SellerID,
		"seller_name":       sellerName,
		"min_order_amount":  eval.Coupon.MinOrderAmount,
		"subtotal":          eval.Subtotal,
		"eligible_subtotal": eval.EligibleSubtotal,
		"discount_amount":   eval.DiscountAmount,
		"final_total":       eval.FinalTotal,
	})
}

func GetAvailableCoupons(c *fiber.Ctx) error {
	now := time.Now()
	coupons := make([]models.Coupon, 0)
	if err := database.DB.Model(&models.Coupon{}).
		Where("is_active = ? AND expiry_date > ? AND (usage_limit IS NULL OR used_count < usage_limit)", true, now).
		Order("seller_id IS NULL DESC, expiry_date ASC").
		Limit(20).
		Find(&coupons).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch active offers"})
	}

	sellerIDs := make([]uint, 0)
	for _, cp := range coupons {
		if cp.SellerID != nil {
			sellerIDs = append(sellerIDs, *cp.SellerID)
		}
	}
	sellerNames := loadSellerNames(sellerIDs)

	out := make([]AvailableCouponResponse, 0, len(coupons))
	for _, cp := range coupons {
		dt, _ := normalizeDiscountType(cp.DiscountType)
		var remaining *int
		if cp.UsageLimit != nil {
			rem := *cp.UsageLimit - cp.UsedCount
			if rem < 0 {
				rem = 0
			}
			remaining = &rem
		}
		name := ""
		if cp.SellerID != nil {
			name = sellerNames[*cp.SellerID]
		}
		out = append(out, AvailableCouponResponse{
			Code:           cp.Code,
			DiscountType:   dt,
			Discount:       cp.Discount,
			SellerID:       cp.SellerID,
			SellerName:     name,
			MinOrderAmount: cp.MinOrderAmount,
			ExpiryDate:     cp.ExpiryDate,
			RemainingUses:  remaining,
		})
	}
	return c.JSON(fiber.Map{"coupons": out})
}
