package handlers

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/middleware"
	"github.com/vishwakarmaritu/marketplace/internal/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func classifyStockAlert(stock, threshold int) string {
	if stock <= 0 {
		return "out_of_stock"
	}
	if threshold > 0 && stock <= threshold {
		return "low_stock"
	}
	return ""
}

func buildStockAlertMessage(title string, stock, threshold int, alertType string) string {
	if alertType == "out_of_stock" {
		return fmt.Sprintf("%q is out of stock (0 units left). Restock to resume sales.", title)
	}
	return fmt.Sprintf("%q is running low (%d unit(s) left, threshold %d).", title, stock, threshold)
}

func syncLowStockAlert(tx *gorm.DB, product models.Product) (string, error) {
	desired := classifyStockAlert(product.Stock, product.LowStockThreshold)

	var active models.SellerAlert
	findErr := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("product_id = ? AND resolved_at IS NULL", product.ID).
		First(&active).Error
	hasActive := findErr == nil
	if findErr != nil && !errors.Is(findErr, gorm.ErrRecordNotFound) {
		return "", findErr
	}

	if desired == "" {
		if !hasActive {
			return "", nil
		}
		now := time.Now()
		return "", tx.Model(&models.SellerAlert{}).
			Where("product_id = ? AND resolved_at IS NULL", product.ID).
			Updates(map[string]interface{}{
				"resolved_at": now,
				"is_read":     true,
			}).Error
	}

	msg := buildStockAlertMessage(product.Title, product.Stock, product.LowStockThreshold, desired)
	if hasActive {
		updates := map[string]interface{}{
			"type":           desired,
			"stock_at_alert": product.Stock,
			"threshold":      product.LowStockThreshold,
			"message":        msg,
		}
		transition := ""
		if active.Type != "out_of_stock" && desired == "out_of_stock" {
			updates["is_read"] = false
			transition = "out_of_stock"
		}
		if err := tx.Model(&active).Updates(updates).Error; err != nil {
			return "", err
		}
		return transition, nil
	}

	alert := models.SellerAlert{
		SellerID:     product.SellerID,
		ProductID:    product.ID,
		Type:         desired,
		StockAtAlert: product.Stock,
		Threshold:    product.LowStockThreshold,
		Message:      msg,
		IsRead:       false,
	}
	// Use a savepoint so a concurrent insert hitting idx_seller_alerts_active_product
	// does not abort the caller's outer transaction.
	insertErr := tx.Transaction(func(sp *gorm.DB) error {
		return sp.Create(&alert).Error
	})
	if insertErr == nil {
		return desired, nil
	}
	if !isUniqueViolation(insertErr) {
		return "", insertErr
	}
	var existing models.SellerAlert
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("product_id = ? AND resolved_at IS NULL", product.ID).
		First(&existing).Error; err != nil {
		return "", err
	}
	updates := map[string]interface{}{
		"type":           desired,
		"stock_at_alert": product.Stock,
		"threshold":      product.LowStockThreshold,
		"message":        msg,
	}
	transition := ""
	if existing.Type != "out_of_stock" && desired == "out_of_stock" {
		updates["is_read"] = false
		transition = "out_of_stock"
	}
	if err := tx.Model(&existing).Updates(updates).Error; err != nil {
		return "", err
	}
	return transition, nil
}

func resolveProductAlerts(tx *gorm.DB, productID uint) error {
	now := time.Now()
	return tx.Model(&models.SellerAlert{}).
		Where("product_id = ? AND resolved_at IS NULL", productID).
		Updates(map[string]interface{}{
			"resolved_at": now,
			"is_read":     true,
		}).Error
}

func ensureSellerAlerts(sellerID *uint) error {
	query := database.DB.Model(&models.Product{}).
		Where("stock = 0 OR (low_stock_threshold > 0 AND stock <= low_stock_threshold)")
	if sellerID != nil {
		query = query.Where("seller_id = ?", *sellerID)
	}

	var products []models.Product
	if err := query.Find(&products).Error; err != nil {
		return err
	}
	if len(products) == 0 {
		return nil
	}

	productIDs := make([]uint, 0, len(products))
	for _, p := range products {
		productIDs = append(productIDs, p.ID)
	}
	existingAlerts := make([]models.SellerAlert, 0)
	if err := database.DB.Where("product_id IN ? AND resolved_at IS NULL", productIDs).
		Find(&existingAlerts).Error; err != nil {
		return err
	}
	activeByProduct := make(map[uint]models.SellerAlert, len(existingAlerts))
	for _, a := range existingAlerts {
		activeByProduct[a.ProductID] = a
	}

	// Only write when an alert is missing or out of sync to avoid needless N+1 queries on GET.
	for _, p := range products {
		desired := classifyStockAlert(p.Stock, p.LowStockThreshold)
		if desired == "" {
			continue
		}
		if active, exists := activeByProduct[p.ID]; exists &&
			active.Type == desired &&
			active.StockAtAlert == p.Stock &&
			active.Threshold == p.LowStockThreshold {
			continue
		}
		if err := database.DB.Transaction(func(tx *gorm.DB) error {
			_, syncErr := syncLowStockAlert(tx, p)
			return syncErr
		}); err != nil {
			return err
		}
	}
	return nil
}

func GetSellerAlerts(c *fiber.Ctx) error {
	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var sellerFilter *uint
	if userRole == models.RoleSeller {
		id := userID
		sellerFilter = &id
	} else if rawSellerID := strings.TrimSpace(c.Query("seller_id")); rawSellerID != "" {
		parsed, parseErr := strconv.ParseUint(rawSellerID, 10, 64)
		if parseErr != nil || parsed == 0 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid seller_id query parameter"})
		}
		id := uint(parsed)
		sellerFilter = &id
	}

	if err := ensureSellerAlerts(sellerFilter); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to sync stock alerts"})
	}

	filter := strings.ToLower(strings.TrimSpace(c.Query("filter")))
	if filter == "" {
		filter = "active"
	}
	if filter != "active" && filter != "unread" && filter != "all" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid filter. Allowed: active, unread, all"})
	}

	baseQuery := database.DB.Model(&models.SellerAlert{})
	if sellerFilter != nil {
		baseQuery = baseQuery.Where("seller_id = ?", *sellerFilter)
	}

	var unreadCount int64
	if err := baseQuery.Session(&gorm.Session{}).
		Where("is_read = ? AND resolved_at IS NULL", false).
		Count(&unreadCount).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count unread alerts"})
	}

	var activeCount int64
	if err := baseQuery.Session(&gorm.Session{}).
		Where("resolved_at IS NULL").
		Count(&activeCount).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count active alerts"})
	}

	listQuery := baseQuery.Session(&gorm.Session{}).Preload("Product", func(tx *gorm.DB) *gorm.DB {
		return tx.Unscoped()
	})
	switch filter {
	case "active":
		listQuery = listQuery.Where("resolved_at IS NULL")
	case "unread":
		listQuery = listQuery.Where("is_read = ? AND resolved_at IS NULL", false)
	}

	alerts := make([]models.SellerAlert, 0)
	if err := listQuery.Order("resolved_at IS NOT NULL ASC, is_read ASC, updated_at DESC, id DESC").Limit(100).Find(&alerts).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch alerts"})
	}

	return c.JSON(fiber.Map{
		"alerts":       alerts,
		"unread_count": unreadCount,
		"active_count": activeCount,
	})
}

func MarkSellerAlertRead(c *fiber.Ctx) error {
	alertID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid alert ID"})
	}

	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var alert models.SellerAlert
	if err := database.DB.First(&alert, alertID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Alert not found"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch alert"})
	}

	if userRole != models.RoleAdmin && alert.SellerID != userID {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Forbidden: You can only manage your own alerts"})
	}

	if err := database.DB.Model(&alert).Update("is_read", true).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to mark alert as read"})
	}
	alert.IsRead = true

	return c.JSON(fiber.Map{
		"message": "Alert marked as read",
		"alert":   alert,
	})
}

func MarkAllSellerAlertsRead(c *fiber.Ctx) error {
	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	query := database.DB.Model(&models.SellerAlert{}).Where("is_read = ?", false)
	if userRole == models.RoleSeller {
		query = query.Where("seller_id = ?", userID)
	} else if rawSellerID := strings.TrimSpace(c.Query("seller_id")); rawSellerID != "" {
		parsed, parseErr := strconv.ParseUint(rawSellerID, 10, 64)
		if parseErr != nil || parsed == 0 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid seller_id query parameter"})
		}
		query = query.Where("seller_id = ?", uint(parsed))
	}

	res := query.Update("is_read", true)
	if res.Error != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to mark alerts as read"})
	}

	return c.JSON(fiber.Map{
		"message": "All alerts marked as read",
		"updated": res.RowsAffected,
	})
}
