package handlers

import (
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gofiber/fiber/v2"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/middleware"
	"github.com/vishwakarmaritu/marketplace/internal/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const maxReasonRunes = 500

type CancelOrderRequest struct {
	Reason string `json:"reason"`
}

type CreateRefundRequest struct {
	Reason string   `json:"reason"`
	Amount *float64 `json:"amount"`
}

type ProcessRefundRequest struct {
	Status               string `json:"status"`
	AdminNote            string `json:"admin_note"`
	RestockItems         *bool  `json:"restock_items"`
	ReturnCarrier        string `json:"return_carrier"`
	ReturnTrackingNumber string `json:"return_tracking_number"`
}

type RefundSummary struct {
	ID                   uint       `json:"id"`
	OrderID              uint       `json:"order_id"`
	BuyerID              uint       `json:"buyer_id"`
	BuyerName            string     `json:"buyer_name,omitempty"`
	OrderStatus          string     `json:"order_status"`
	OrderTotal           float64    `json:"order_total"`
	OrderItemsRestocked  bool       `json:"order_items_restocked"`
	Type                 string     `json:"type"`
	Amount               float64    `json:"amount"`
	Reason               string     `json:"reason"`
	Status               string     `json:"status"`
	RestockItems         bool       `json:"restock_items"`
	RefundReference      string     `json:"refund_reference,omitempty"`
	ReturnCarrier        string     `json:"return_carrier,omitempty"`
	ReturnTrackingNumber string     `json:"return_tracking_number,omitempty"`
	AdminNote            string     `json:"admin_note"`
	ProcessedBy          *uint      `json:"processed_by"`
	ProcessedAt          *time.Time `json:"processed_at"`
	CreatedAt            time.Time  `json:"created_at"`
	UpdatedAt            time.Time  `json:"updated_at"`
}

var validRefundStatuses = map[string]bool{
	"Requested": true,
	"Approved":  true,
	"Processed": true,
	"Rejected":  true,
}

func canCancelOrderStatus(status string, role models.Role) bool {
	if role == models.RoleBuyer {
		return status == "Placed"
	}
	if role == models.RoleOperations || role == models.RoleAdmin {
		return status == "Placed" || status == "Packed"
	}
	return false
}

func restockOrderItems(tx *gorm.DB, order *models.Order) error {
	if order.ItemsRestocked {
		return newHTTPError(fiber.StatusConflict, "Order items have already been restocked")
	}

	var items []models.OrderItem
	if err := tx.Where("order_id = ?", order.ID).Find(&items).Error; err != nil {
		return err
	}
	if len(items) == 0 {
		return nil
	}

	qtyByProduct := make(map[uint]int, len(items))
	productIDs := make([]uint, 0, len(items))
	for _, item := range items {
		if item.Quantity <= 0 {
			continue
		}
		if _, exists := qtyByProduct[item.ProductID]; !exists {
			productIDs = append(productIDs, item.ProductID)
		}
		qtyByProduct[item.ProductID] += item.Quantity
	}
	sort.Slice(productIDs, func(i, j int) bool { return productIDs[i] < productIDs[j] })

	for _, productID := range productIDs {
		qty := qtyByProduct[productID]
		var product models.Product
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&product, productID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			// Product was deleted after purchase; skip restocking silently.
			continue
		}
		if err != nil {
			return err
		}
		product.Stock += qty
		if err := tx.Model(&product).Update("stock", product.Stock).Error; err != nil {
			return err
		}
		if _, err := syncLowStockAlert(tx, product); err != nil {
			return err
		}
	}
	order.ItemsRestocked = true
	return tx.Model(order).Update("items_restocked", true).Error
}

func CancelOrder(c *fiber.Ctx) error {
	orderID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid order ID"})
	}

	actorID, actorRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req CancelOrderRequest
	_ = c.BodyParser(&req)

	reason := strings.TrimSpace(req.Reason)
	if utf8.RuneCountInString(reason) > maxReasonRunes {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": fmt.Sprintf("Cancellation reason must be %d characters or fewer", maxReasonRunes),
		})
	}
	if reason == "" {
		if actorRole == models.RoleBuyer {
			reason = "Cancelled by buyer"
		} else {
			reason = fmt.Sprintf("Cancelled by %s", actorRole)
		}
	}

	var updatedOrder models.Order
	var refundRecord *models.RefundRequest

	err = database.DB.Transaction(func(tx *gorm.DB) error {
		var order models.Order
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Preload("Payment").
			First(&order, orderID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Order not found")
			}
			return err
		}

		if actorRole == models.RoleBuyer && order.BuyerID != actorID {
			return newHTTPError(fiber.StatusForbidden, "Unauthorized to cancel this order")
		}
		if !canCancelOrderStatus(order.Status, actorRole) {
			if actorRole == models.RoleBuyer {
				return newHTTPError(fiber.StatusConflict, fmt.Sprintf("Orders in %q status cannot be cancelled by buyer. Only Placed orders can be cancelled.", order.Status))
			}
			return newHTTPError(fiber.StatusConflict, fmt.Sprintf("Orders in %q status cannot be cancelled. Only Placed or Packed orders can be cancelled.", order.Status))
		}

		now := time.Now()
		order.Status = "Cancelled"
		order.CancelledAt = &now
		order.CancelReason = reason
		if err := tx.Model(&order).Updates(map[string]interface{}{
			"status":        order.Status,
			"cancelled_at":  now,
			"cancel_reason": reason,
		}).Error; err != nil {
			return err
		}

		if err := restockOrderItems(tx, &order); err != nil {
			return err
		}

		if order.CouponID != nil {
			if err := tx.Model(&models.Coupon{}).
				Where("id = ?", *order.CouponID).
				Update("used_count", gorm.Expr("GREATEST(used_count - 1, 0)")).Error; err != nil {
				return err
			}
		} else if order.CouponCode != "" {
			// Legacy orders placed before coupon_id was persisted: match only coupons created
			// at or before the order so recreated codes are never decremented accidentally.
			if err := tx.Model(&models.Coupon{}).
				Where("code = ? AND created_at <= ?", order.CouponCode, order.CreatedAt).
				Update("used_count", gorm.Expr("GREATEST(used_count - 1, 0)")).Error; err != nil {
				return err
			}
		}

		eventNote := fmt.Sprintf("Order cancelled: %s", reason)
		if order.Payment != nil && order.Payment.Status == "Approved" {
			refundRef := generateMockRef("RFD")
			if err := tx.Model(order.Payment).Updates(map[string]interface{}{
				"status":           "Refunded",
				"refund_reference": refundRef,
				"refunded_at":      now,
			}).Error; err != nil {
				return err
			}

			rec := models.RefundRequest{
				OrderID:         order.ID,
				BuyerID:         order.BuyerID,
				Type:            "cancellation",
				Amount:          order.TotalAmount,
				Reason:          reason,
				Status:          "Processed",
				RestockItems:    true,
				RefundReference: refundRef,
				AdminNote:       "Automatic mock refund on pre-shipment cancellation",
				ProcessedBy:     &actorID,
				ProcessedAt:     &now,
			}
			if err := tx.Create(&rec).Error; err != nil {
				return err
			}
			refundRecord = &rec
			eventNote = fmt.Sprintf("Order cancelled — refund issued (%s): %s", refundRef, reason)
		}

		event := models.OrderStatusEvent{
			OrderID:   order.ID,
			Status:    "Cancelled",
			ChangedBy: &actorID,
			Note:      eventNote,
		}
		if err := tx.Create(&event).Error; err != nil {
			return err
		}

		return preloadOrderDetails(tx).First(&updatedOrder, order.ID).Error
	})
	if err != nil {
		return respondHTTPError(c, err, "Failed to cancel order")
	}

	go func(ord models.Order, role models.Role, cancelMsg string) {
		if role != models.RoleBuyer {
			notifyUsers(
				[]uint{ord.BuyerID},
				"order.cancelled",
				fmt.Sprintf("Order #%d cancelled", ord.ID),
				fmt.Sprintf("Cancelled: %s. Mock refund issued.", cancelMsg),
				fmt.Sprintf("/orders/%d", ord.ID),
			)
		} else {
			notifyRole(
				models.RoleOperations,
				"order.cancelled",
				fmt.Sprintf("Order #%d cancelled by buyer", ord.ID),
				fmt.Sprintf("Reason: %s", cancelMsg),
				"/ops",
			)
		}
		notifyUsers(
			getOrderSellerIDs(ord.ID),
			"order.cancelled",
			fmt.Sprintf("Order #%d cancelled", ord.ID),
			"Item stock has been restored to inventory.",
			fmt.Sprintf("/orders/%d", ord.ID),
		)
	}(updatedOrder, actorRole, reason)

	resp := fiber.Map{
		"message": "Order cancelled, stock restored, and refund processed",
		"order":   updatedOrder,
	}
	if refundRecord != nil {
		resp["refund"] = refundRecord
	}
	return c.JSON(resp)
}

func RequestRefund(c *fiber.Ctx) error {
	orderID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid order ID"})
	}

	buyerID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req CreateRefundRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}

	reason := strings.TrimSpace(req.Reason)
	if reason == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Refund reason is required"})
	}
	if utf8.RuneCountInString(reason) > maxReasonRunes {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": fmt.Sprintf("Refund reason must be %d characters or fewer", maxReasonRunes),
		})
	}

	var refund models.RefundRequest
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		var order models.Order
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&order, orderID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Order not found")
			}
			return err
		}
		if order.BuyerID != buyerID {
			return newHTTPError(fiber.StatusForbidden, "Unauthorized to request a refund for this order")
		}
		if order.Status == "Placed" {
			return newHTTPError(fiber.StatusBadRequest, "This order has not been packed yet — cancel it directly instead")
		}
		if order.Status != "Delivered" {
			return newHTTPError(fiber.StatusBadRequest, fmt.Sprintf("Refund requests are only available for Delivered orders (current status: %s)", order.Status))
		}

		var committedAmount float64
		if err := tx.Model(&models.RefundRequest{}).
			Select("COALESCE(SUM(amount), 0)").
			Where("order_id = ? AND status IN ?", orderID, []string{"Requested", "Approved", "Processed"}).
			Scan(&committedAmount).Error; err != nil {
			return err
		}
		remaining := roundMoney(order.TotalAmount - committedAmount)
		if remaining <= 0 {
			return newHTTPError(fiber.StatusConflict, "The full amount of this order already has an active or completed refund request")
		}

		reqAmount := remaining
		if req.Amount != nil {
			if !isFinite(*req.Amount) || roundMoney(*req.Amount) <= 0 {
				return newHTTPError(fiber.StatusBadRequest, "Refund amount must be greater than 0")
			}
			reqAmount = roundMoney(*req.Amount)
			if reqAmount > remaining {
				return newHTTPError(fiber.StatusBadRequest, fmt.Sprintf("Refund amount ($%.2f) exceeds remaining refundable balance ($%.2f)", reqAmount, remaining))
			}
		}

		refund = models.RefundRequest{
			OrderID: order.ID,
			BuyerID: buyerID,
			Type:    "refund",
			Amount:  reqAmount,
			Reason:  reason,
			Status:  "Requested",
		}
		return tx.Create(&refund).Error
	})
	if err != nil {
		return respondHTTPError(c, err, "Failed to submit refund request")
	}

	go func(rf models.RefundRequest) {
		notifyRole(
			models.RoleAdmin,
			"refund.requested",
			fmt.Sprintf("Refund requested: Order #%d", rf.OrderID),
			fmt.Sprintf("$%.2f requested — %s", rf.Amount, rf.Reason),
			"/admin",
		)
	}(refund)

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{
		"message": "Refund request submitted for admin review",
		"refund":  refund,
	})
}

type SellerRefundSummary struct {
	ID           uint       `json:"id"`
	OrderID      uint       `json:"order_id"`
	OrderStatus  string     `json:"order_status"`
	Type         string     `json:"type"`
	Status       string     `json:"status"`
	RestockItems bool       `json:"restock_items"`
	ProcessedAt  *time.Time `json:"processed_at"`
	CreatedAt    time.Time  `json:"created_at"`
	UpdatedAt    time.Time  `json:"updated_at"`
}

func GetRefunds(c *fiber.Ctx) error {
	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	page, limit, offset := parsePagination(c, 20, 100)
	statusFilter := strings.TrimSpace(c.Query("status"))
	if statusFilter != "" && !validRefundStatuses[statusFilter] {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": "Invalid status filter. Allowed: Requested, Approved, Processed, Rejected",
		})
	}

	typeFilter := strings.ToLower(strings.TrimSpace(c.Query("type")))
	if typeFilter != "" && typeFilter != "cancellation" && typeFilter != "refund" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": "Invalid type filter. Allowed: cancellation, refund",
		})
	}
	searchRaw := strings.TrimSpace(c.Query("search"))

	if userRole == models.RoleSeller {
		baseQuery := database.DB.Table("refund_requests").
			Joins("JOIN order_items ON order_items.order_id = refund_requests.order_id AND order_items.deleted_at IS NULL").
			Joins("JOIN products ON products.id = order_items.product_id").
			Where("refund_requests.deleted_at IS NULL AND products.seller_id = ?", userID)
		if statusFilter != "" {
			baseQuery = baseQuery.Where("refund_requests.status = ?", statusFilter)
		}
		if typeFilter != "" {
			baseQuery = baseQuery.Where("refund_requests.type = ?", typeFilter)
		}
		if rawOrderID := strings.TrimSpace(c.Query("order_id")); rawOrderID != "" {
			orderID, parseErr := parseQueryUint(rawOrderID)
			if parseErr != nil {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid order_id query parameter"})
			}
			baseQuery = baseQuery.Where("refund_requests.order_id = ?", orderID)
		}

		var total int64
		if err := baseQuery.Session(&gorm.Session{}).Distinct("refund_requests.id").Count(&total).Error; err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count refund requests"})
		}

		sellerRefunds := make([]SellerRefundSummary, 0)
		if err := baseQuery.Session(&gorm.Session{}).
			Select("DISTINCT refund_requests.id, refund_requests.order_id, COALESCE(orders.status, '') AS order_status, refund_requests.type, refund_requests.status, refund_requests.restock_items, refund_requests.processed_at, refund_requests.created_at, refund_requests.updated_at").
			Joins("LEFT JOIN orders ON orders.id = refund_requests.order_id").
			Order("refund_requests.created_at DESC, refund_requests.id DESC").
			Limit(limit).Offset(offset).
			Scan(&sellerRefunds).Error; err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch refund requests"})
		}

		return c.JSON(fiber.Map{
			"refunds": sellerRefunds,
			"total":   total,
			"page":    page,
			"limit":   limit,
		})
	}

	baseQuery := database.DB.Table("refund_requests").
		Joins("LEFT JOIN users ON users.id = refund_requests.buyer_id").
		Joins("LEFT JOIN orders ON orders.id = refund_requests.order_id").
		Where("refund_requests.deleted_at IS NULL")
	if userRole == models.RoleBuyer {
		baseQuery = baseQuery.Where("refund_requests.buyer_id = ?", userID)
	}
	if statusFilter != "" {
		baseQuery = baseQuery.Where("refund_requests.status = ?", statusFilter)
	}
	if typeFilter != "" {
		baseQuery = baseQuery.Where("refund_requests.type = ?", typeFilter)
	}
	if rawOrderID := strings.TrimSpace(c.Query("order_id")); rawOrderID != "" {
		orderID, parseErr := parseQueryUint(rawOrderID)
		if parseErr != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid order_id query parameter"})
		}
		baseQuery = baseQuery.Where("refund_requests.order_id = ?", orderID)
	}
	if searchRaw != "" {
		like := "%" + escapeLikePattern(searchRaw) + "%"
		cleanedID := strings.TrimPrefix(searchRaw, "#")
		if parsedID, parseErr := strconv.ParseUint(cleanedID, 10, 64); parseErr == nil && parsedID > 0 {
			if userRole == models.RoleBuyer {
				baseQuery = baseQuery.Where(`refund_requests.id = ? OR refund_requests.order_id = ? OR refund_requests.reason ILIKE ? ESCAPE '\' OR refund_requests.refund_reference ILIKE ? ESCAPE '\'`, uint(parsedID), uint(parsedID), like, like)
			} else {
				baseQuery = baseQuery.Where(`refund_requests.id = ? OR refund_requests.order_id = ? OR refund_requests.reason ILIKE ? ESCAPE '\' OR refund_requests.refund_reference ILIKE ? ESCAPE '\' OR users.name ILIKE ? ESCAPE '\' OR users.email ILIKE ? ESCAPE '\'`, uint(parsedID), uint(parsedID), like, like, like, like)
			}
		} else {
			if userRole == models.RoleBuyer {
				baseQuery = baseQuery.Where(`refund_requests.reason ILIKE ? ESCAPE '\' OR refund_requests.refund_reference ILIKE ? ESCAPE '\'`, like, like)
			} else {
				baseQuery = baseQuery.Where(`refund_requests.reason ILIKE ? ESCAPE '\' OR refund_requests.refund_reference ILIKE ? ESCAPE '\' OR users.name ILIKE ? ESCAPE '\' OR users.email ILIKE ? ESCAPE '\'`, like, like, like, like)
			}
		}
	}

	var total int64
	if err := baseQuery.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count refund requests"})
	}

	refunds := make([]RefundSummary, 0)
	if err := baseQuery.Session(&gorm.Session{}).
		Select("refund_requests.id, refund_requests.order_id, refund_requests.buyer_id, COALESCE(users.name, 'Customer') AS buyer_name, COALESCE(orders.status, '') AS order_status, COALESCE(orders.total_amount, 0) AS order_total, COALESCE(orders.items_restocked, false) AS order_items_restocked, refund_requests.type, refund_requests.amount, refund_requests.reason, refund_requests.status, refund_requests.restock_items, refund_requests.refund_reference, refund_requests.return_carrier, refund_requests.return_tracking_number, refund_requests.admin_note, refund_requests.processed_by, refund_requests.processed_at, refund_requests.created_at, refund_requests.updated_at").
		Order("refund_requests.created_at DESC, refund_requests.id DESC").
		Limit(limit).Offset(offset).
		Scan(&refunds).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch refund requests"})
	}

	return c.JSON(fiber.Map{
		"refunds": refunds,
		"total":   total,
		"page":    page,
		"limit":   limit,
	})
}

func parseQueryUint(raw string) (uint, error) {
	parsed, err := strconv.ParseUint(raw, 10, 64)
	if err != nil || parsed == 0 {
		return 0, errors.New("invalid uint")
	}
	return uint(parsed), nil
}

func AdminProcessRefund(c *fiber.Ctx) error {
	refundID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid refund request ID"})
	}

	adminID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req ProcessRefundRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}

	nextStatus := strings.TrimSpace(req.Status)
	if nextStatus != "Approved" && nextStatus != "Processed" && nextStatus != "Rejected" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": "Invalid status. Allowed: Approved, Processed, Rejected",
		})
	}
	adminNote := strings.TrimSpace(req.AdminNote)
	if nextStatus == "Rejected" && adminNote == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": "admin_note is required when rejecting a refund request",
		})
	}

	var refund models.RefundRequest
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&refund, refundID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Refund request not found")
			}
			return err
		}

		if refund.Status == "Processed" || refund.Status == "Rejected" {
			return newHTTPError(fiber.StatusConflict, fmt.Sprintf("Refund request is already %q and cannot be modified", refund.Status))
		}

		now := time.Now()
		if nextStatus == "Rejected" {
			refund.Status = "Rejected"
			refund.AdminNote = adminNote
			refund.ProcessedBy = &adminID
			refund.ProcessedAt = &now
			return tx.Model(&refund).Updates(map[string]interface{}{
				"status":       "Rejected",
				"admin_note":   adminNote,
				"processed_by": adminID,
				"processed_at": now,
			}).Error
		}

		returnCarrier := strings.TrimSpace(req.ReturnCarrier)
		returnTracking := strings.TrimSpace(req.ReturnTrackingNumber)
		if len(returnCarrier) > 60 {
			return newHTTPError(fiber.StatusBadRequest, "return_carrier must be 60 characters or fewer")
		}
		if len(returnTracking) > 100 {
			return newHTTPError(fiber.StatusBadRequest, "return_tracking_number must be 100 characters or fewer")
		}

		if nextStatus == "Approved" {
			updates := map[string]interface{}{"status": "Approved"}
			refund.Status = "Approved"
			if adminNote != "" {
				updates["admin_note"] = adminNote
				refund.AdminNote = adminNote
			}
			if returnCarrier != "" {
				updates["return_carrier"] = returnCarrier
				refund.ReturnCarrier = returnCarrier
			}
			if returnTracking != "" {
				updates["return_tracking_number"] = returnTracking
				refund.ReturnTrackingNumber = returnTracking
			}
			return tx.Model(&refund).Updates(updates).Error
		}

		// Processing the refund updates order, payment, optional restock, and timeline atomically.
		var order models.Order
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Preload("Payment").
			First(&order, refund.OrderID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Associated order not found")
			}
			return err
		}
		if order.Status == "Refunded" || order.Status == "Cancelled" || order.Status == "Failed" {
			return newHTTPError(fiber.StatusConflict, fmt.Sprintf("Order in status %q cannot be refunded", order.Status))
		}

		var alreadyProcessed float64
		if err := tx.Model(&models.RefundRequest{}).
			Select("COALESCE(SUM(amount), 0)").
			Where("order_id = ? AND status = ? AND id <> ?", order.ID, "Processed", refund.ID).
			Scan(&alreadyProcessed).Error; err != nil {
			return err
		}
		isFullRefund := roundMoney(alreadyProcessed+refund.Amount) >= roundMoney(order.TotalAmount)-0.005

		restock := refund.RestockItems
		if req.RestockItems != nil {
			restock = *req.RestockItems
		}
		if restock {
			if !isFullRefund {
				return newHTTPError(fiber.StatusBadRequest, "Whole-order restocking is only available when completing a full refund. Uncheck restock items for partial refunds.")
			}
			if err := restockOrderItems(tx, &order); err != nil {
				return err
			}
		}

		refundRef := generateMockRef("RFD")
		refundUpdates := map[string]interface{}{
			"status":           "Processed",
			"restock_items":    restock,
			"refund_reference": refundRef,
			"processed_by":     adminID,
			"processed_at":     now,
		}
		refund.Status = "Processed"
		refund.RestockItems = restock
		refund.RefundReference = refundRef
		if returnCarrier != "" {
			refundUpdates["return_carrier"] = returnCarrier
			refund.ReturnCarrier = returnCarrier
		}
		if returnTracking != "" {
			refundUpdates["return_tracking_number"] = returnTracking
			refund.ReturnTrackingNumber = returnTracking
		}
		if adminNote != "" {
			refundUpdates["admin_note"] = adminNote
			refund.AdminNote = adminNote
		}
		refund.ProcessedBy = &adminID
		refund.ProcessedAt = &now
		if err := tx.Model(&refund).Updates(refundUpdates).Error; err != nil {
			return err
		}

		if isFullRefund {
			if err := tx.Model(&order).Updates(map[string]interface{}{
				"status":      "Refunded",
				"refunded_at": now,
			}).Error; err != nil {
				return err
			}
		}

		if order.Payment != nil {
			payStatus := "Partially Refunded"
			if isFullRefund {
				payStatus = "Refunded"
			}
			if err := tx.Model(order.Payment).Updates(map[string]interface{}{
				"status":           payStatus,
				"refund_reference": refundRef,
				"refunded_at":      now,
			}).Error; err != nil {
				return err
			}
		}

		eventStatus := order.Status
		note := fmt.Sprintf("Partial refund of $%.2f processed (%s)", refund.Amount, refundRef)
		if isFullRefund {
			eventStatus = "Refunded"
			note = fmt.Sprintf("Refund processed (%s)", refundRef)
		}
		if adminNote != "" {
			note = fmt.Sprintf("%s: %s", note, adminNote)
		}
		// Post-delivery refunds intentionally leave coupon used_count intact so single-use
		// promotions are not re-issued after fulfillment.
		event := models.OrderStatusEvent{
			OrderID:   order.ID,
			Status:    eventStatus,
			ChangedBy: &adminID,
			Note:      note,
		}
		return tx.Create(&event).Error
	})
	if err != nil {
		return respondHTTPError(c, err, "Failed to process refund request")
	}

	go func(rf models.RefundRequest) {
		body := fmt.Sprintf("Your refund request for Order #%d ($%.2f) is now %s.", rf.OrderID, rf.Amount, rf.Status)
		if rf.AdminNote != "" {
			body += " Note: " + rf.AdminNote
		}
		notifyUsers(
			[]uint{rf.BuyerID},
			"refund.updated",
			fmt.Sprintf("Refund #%d %s", rf.ID, rf.Status),
			body,
			fmt.Sprintf("/orders/%d", rf.OrderID),
		)
		if rf.Status == "Approved" || rf.Status == "Processed" {
			sellerBody := fmt.Sprintf("A refund request for Order #%d is now %s.", rf.OrderID, rf.Status)
			if rf.Status == "Processed" && rf.RestockItems {
				sellerBody += " Returned items have been restocked."
			}
			notifyUsers(
				getOrderSellerIDs(rf.OrderID),
				"refund.updated",
				fmt.Sprintf("Order #%d refund %s", rf.OrderID, rf.Status),
				sellerBody,
				fmt.Sprintf("/orders/%d", rf.OrderID),
			)
		}
	}(refund)

	return c.JSON(fiber.Map{
		"message": fmt.Sprintf("Refund request %s", strings.ToLower(refund.Status)),
		"refund":  refund,
	})
}
