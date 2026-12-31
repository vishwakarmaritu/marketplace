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

type CheckoutRequest struct {
	CouponCode      string `json:"coupon_code"`
	PaymentCard     string `json:"payment_card"`
	PaymentMethod   string `json:"payment_method"`
	PaymentDetail   string `json:"payment_detail"`
	ShippingAddress string `json:"shipping_address"`
	IdempotencyKey  string `json:"idempotency_key"`
}

func findOrderByIdempotencyKey(buyerID uint, key string) (*models.Order, error) {
	if key == "" {
		return nil, gorm.ErrRecordNotFound
	}
	var existing models.Order
	err := preloadOrderDetails(database.DB).
		Where("buyer_id = ? AND idempotency_key = ?", buyerID, key).
		First(&existing).Error
	if err != nil {
		return nil, err
	}
	return &existing, nil
}

func respondReplayedOrder(c *fiber.Ctx, order *models.Order) error {
	if order.Status == "Failed" {
		return c.Status(fiber.StatusPaymentRequired).JSON(fiber.Map{
			"error":    "Payment failed. Check mock payment details and try again.",
			"order":    order,
			"replayed": true,
		})
	}
	return c.Status(fiber.StatusOK).JSON(fiber.Map{
		"message":  "Order already processed",
		"order":    order,
		"replayed": true,
	})
}

var validOrderFilterStatuses = map[string]bool{
	"Placed":    true,
	"Packed":    true,
	"Shipped":   true,
	"Delivered": true,
	"Cancelled": true,
	"Refunded":  true,
	"Failed":    true,
}

func processMockPayment(method, credential string) (bool, string) {
	trimmed := strings.TrimSpace(credential)
	switch method {
	case "card":
		return trimmed == "1234-mock", generateMockRef("CARD")
	case "upi":
		return trimmed == "mock@upi", generateMockRef("UPI")
	case "wallet":
		return trimmed == "mock-wallet", generateMockRef("WLT")
	default:
		return false, generateMockRef("PAY")
	}
}

func preloadOrderDetails(db *gorm.DB) *gorm.DB {
	return db.
		Preload("Items.Product", func(tx *gorm.DB) *gorm.DB {
			return tx.Unscoped()
		}).
		Preload("Payment").
		Preload("StatusEvents", func(tx *gorm.DB) *gorm.DB {
			return tx.Order("created_at ASC, id ASC")
		})
}

const maxShippingAddressRunes = 500

func validateShippingAddress(raw string) (string, error) {
	addr := strings.TrimSpace(raw)
	if addr == "" {
		return "", errors.New("Shipping address is required")
	}
	if utf8.RuneCountInString(addr) > maxShippingAddressRunes {
		return "", fmt.Errorf("Shipping address must be %d characters or fewer", maxShippingAddressRunes)
	}
	return addr, nil
}

func sanitizeNoteForSeller(status, note string) string {
	switch status {
	case "Placed":
		if strings.HasPrefix(note, "Order placed via ") {
			return "Order placed"
		}
	case "Failed":
		if strings.HasPrefix(note, "Mock ") && strings.Contains(note, "payment declined") {
			return "Payment failed"
		}
	case "Cancelled":
		if strings.Contains(note, "RFD-") {
			return "Order cancelled"
		}
	case "Refunded":
		if strings.Contains(note, "RFD-") {
			return "Order refunded"
		}
	}
	return note
}

func scopeOrderForSeller(order models.Order, sellerID uint) (SellerOrderResponse, bool) {
	filtered := make([]models.OrderItem, 0)
	var sellerSubtotal float64
	for _, item := range order.Items {
		if item.Product.SellerID == sellerID {
			filtered = append(filtered, item)
			sellerSubtotal += float64(item.Quantity) * item.Price
		}
	}
	if len(filtered) == 0 {
		return SellerOrderResponse{}, false
	}

	var events []SellerOrderEvent
	if len(order.StatusEvents) > 0 {
		events = make([]SellerOrderEvent, 0, len(order.StatusEvents))
		for _, ev := range order.StatusEvents {
			events = append(events, SellerOrderEvent{
				ID:        ev.ID,
				OrderID:   ev.OrderID,
				Status:    ev.Status,
				Note:      sanitizeNoteForSeller(ev.Status, ev.Note),
				CreatedAt: ev.CreatedAt,
			})
		}
	}

	return SellerOrderResponse{
		ID:             order.ID,
		CreatedAt:      order.CreatedAt,
		UpdatedAt:      order.UpdatedAt,
		Status:         order.Status,
		SellerSubtotal: roundMoney(sellerSubtotal),
		TrackingNumber: order.TrackingNumber,
		PackedAt:       order.PackedAt,
		ShippedAt:      order.ShippedAt,
		DeliveredAt:    order.DeliveredAt,
		CancelledAt:    order.CancelledAt,
		RefundedAt:     order.RefundedAt,
		Items:          filtered,
		StatusEvents:   events,
	}, true
}

func Checkout(c *fiber.Ctx) error {
	buyerID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req CheckoutRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}

	paymentMethod := strings.ToLower(strings.TrimSpace(req.PaymentMethod))
	if paymentMethod == "" {
		paymentMethod = "card"
	}
	switch paymentMethod {
	case "card", "upi", "wallet":
		// valid
	default:
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": "Invalid payment_method. Allowed values: card, upi, wallet",
		})
	}

	paymentCredential := strings.TrimSpace(req.PaymentCard)
	if paymentCredential == "" {
		paymentCredential = strings.TrimSpace(req.PaymentDetail)
	}
	shippingAddress, addrErr := validateShippingAddress(req.ShippingAddress)
	if addrErr != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": addrErr.Error()})
	}

	idempotencyKey := strings.TrimSpace(c.Get("Idempotency-Key"))
	if idempotencyKey == "" {
		idempotencyKey = strings.TrimSpace(req.IdempotencyKey)
	}
	if utf8.RuneCountInString(idempotencyKey) > 128 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Idempotency-Key must be 128 characters or fewer"})
	}
	if idempotencyKey != "" {
		if existing, findErr := findOrderByIdempotencyKey(buyerID, idempotencyKey); findErr == nil {
			return respondReplayedOrder(c, existing)
		} else if !errors.Is(findErr, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to verify idempotency key"})
		}
	}

	var order models.Order
	var paymentFailed bool
	var stockTransitions []stockAlertTransition

	err = database.DB.Transaction(func(tx *gorm.DB) error {
		var cart models.Cart
		if err := tx.Preload("Items").Where("user_id = ?", buyerID).First(&cart).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusBadRequest, "Cannot checkout: Cart is empty")
			}
			return err
		}
		if len(cart.Items) == 0 {
			return newHTTPError(fiber.StatusBadRequest, "Cannot checkout: Cart is empty")
		}

		// Lock products in deterministic ID order to avoid deadlocks.
		qtyByProduct := make(map[uint]int, len(cart.Items))
		productIDs := make([]uint, 0, len(cart.Items))
		for _, item := range cart.Items {
			if item.Quantity <= 0 {
				return newHTTPError(fiber.StatusBadRequest, "Cart contains an invalid item quantity")
			}
			if _, exists := qtyByProduct[item.ProductID]; !exists {
				productIDs = append(productIDs, item.ProductID)
			}
			qtyByProduct[item.ProductID] += item.Quantity
		}
		sort.Slice(productIDs, func(i, j int) bool { return productIDs[i] < productIDs[j] })

		productsByID := make(map[uint]models.Product, len(productIDs))
		for _, productID := range productIDs {
			var product models.Product
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&product, productID).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return newHTTPError(fiber.StatusNotFound, "One or more products in your cart no longer exist")
				}
				return err
			}
			if product.Stock < qtyByProduct[productID] {
				return newHTTPError(
					fiber.StatusConflict,
					fmt.Sprintf("Insufficient stock for %q: requested %d, available %d", product.Title, qtyByProduct[productID], product.Stock),
				)
			}
			productsByID[productID] = product
		}

		lines := make([]cartLine, 0, len(cart.Items))
		orderItems := make([]models.OrderItem, 0, len(cart.Items))
		var subtotal float64
		for _, item := range cart.Items {
			product := productsByID[item.ProductID]
			subtotal += float64(item.Quantity) * product.Price
			lines = append(lines, cartLine{
				ProductID: item.ProductID,
				SellerID:  product.SellerID,
				Price:     product.Price,
				Quantity:  item.Quantity,
			})
			orderItems = append(orderItems, models.OrderItem{
				ProductID: item.ProductID,
				Quantity:  item.Quantity,
				Price:     product.Price,
			})
		}
		subtotal = roundMoney(subtotal)
		discountAmount := 0.0
		finalTotal := subtotal
		appliedCouponCode := ""
		var appliedCoupon *models.Coupon

		if strings.TrimSpace(req.CouponCode) != "" {
			eval, evalErr := evaluateCouponForCart(tx, req.CouponCode, lines, time.Now(), true)
			if evalErr != nil {
				return evalErr
			}
			appliedCoupon = eval.Coupon
			appliedCouponCode = eval.Coupon.Code
			discountAmount = eval.DiscountAmount
			finalTotal = eval.FinalTotal
		}

		paymentSuccessful, paymentRef := processMockPayment(paymentMethod, paymentCredential)
		orderStatus := "Placed"
		paymentStatus := "Approved"
		eventNote := fmt.Sprintf("Order placed via %s (%s)", paymentMethod, paymentRef)
		if !paymentSuccessful {
			orderStatus = "Failed"
			paymentStatus = "Failed"
			paymentFailed = true
			eventNote = fmt.Sprintf("Mock %s payment declined (%s)", paymentMethod, paymentRef)
		}

		var appliedCouponID *uint
		if appliedCoupon != nil {
			id := appliedCoupon.ID
			appliedCouponID = &id
		}

		var idemKeyPtr *string
		if idempotencyKey != "" {
			k := idempotencyKey
			idemKeyPtr = &k
		}

		order = models.Order{
			BuyerID:         buyerID,
			Status:          orderStatus,
			Subtotal:        subtotal,
			DiscountAmount:  discountAmount,
			CouponID:        appliedCouponID,
			CouponCode:      appliedCouponCode,
			TotalAmount:     finalTotal,
			IdempotencyKey:  idemKeyPtr,
			ShippingAddress: shippingAddress,
			Items:           orderItems,
		}

		if err := tx.Create(&order).Error; err != nil {
			return err
		}

		payment := models.Payment{
			OrderID:   order.ID,
			Method:    paymentMethod,
			Status:    paymentStatus,
			Reference: paymentRef,
			Amount:    finalTotal,
		}
		if err := tx.Create(&payment).Error; err != nil {
			return err
		}

		changedBy := buyerID
		event := models.OrderStatusEvent{
			OrderID:   order.ID,
			Status:    orderStatus,
			ChangedBy: &changedBy,
			Note:      eventNote,
		}
		if err := tx.Create(&event).Error; err != nil {
			return err
		}

		order.Payment = &payment
		order.StatusEvents = []models.OrderStatusEvent{event}

		if !paymentSuccessful {
			// Return nil so the Failed order & payment records persist while stock, coupon count, and cart stay untouched.
			return nil
		}

		for _, productID := range productIDs {
			qty := qtyByProduct[productID]
			res := tx.Model(&models.Product{}).
				Where("id = ? AND stock >= ?", productID, qty).
				Update("stock", gorm.Expr("stock - ?", qty))
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected != 1 {
				return newHTTPError(fiber.StatusConflict, "Stock changed during checkout; please try again")
			}
			updatedProd := productsByID[productID]
			updatedProd.Stock -= qty
			alertType, syncErr := syncLowStockAlert(tx, updatedProd)
			if syncErr != nil {
				return syncErr
			}
			if alertType != "" {
				stockTransitions = append(stockTransitions, stockAlertTransition{
					Product:   updatedProd,
					AlertType: alertType,
				})
			}
		}

		if appliedCoupon != nil {
			res := tx.Model(&models.Coupon{}).
				Where("id = ? AND (usage_limit IS NULL OR used_count < usage_limit)", appliedCoupon.ID).
				Update("used_count", gorm.Expr("used_count + 1"))
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected != 1 {
				return newHTTPError(fiber.StatusConflict, "Coupon usage limit was reached during checkout")
			}
		}

		// Hard-delete cart items while keeping the Cart row intact so future checkouts never hit carts.user_id unique constraint.
		if err := tx.Unscoped().Where("cart_id = ?", cart.ID).Delete(&models.CartItem{}).Error; err != nil {
			return err
		}

		return nil
	})
	if err != nil {
		if idempotencyKey != "" && isUniqueViolation(err) {
			if existing, findErr := findOrderByIdempotencyKey(buyerID, idempotencyKey); findErr == nil {
				return respondReplayedOrder(c, existing)
			}
		}
		return respondHTTPError(c, err, "Failed to process checkout")
	}

	if paymentFailed {
		return c.Status(fiber.StatusPaymentRequired).JSON(fiber.Map{
			"error": "Payment failed. Check mock payment details and try again.",
			"order": order,
		})
	}

	// Emit real-time notifications strictly after the checkout transaction commits.
	go func(ord models.Order, transitions []stockAlertTransition) {
		notifyUsers(
			[]uint{ord.BuyerID},
			"order.placed",
			fmt.Sprintf("Order #%d placed", ord.ID),
			fmt.Sprintf("Payment approved ($%.2f). Preparing for fulfillment.", ord.TotalAmount),
			fmt.Sprintf("/orders/%d", ord.ID),
		)
		sellerIDs := getOrderSellerIDs(ord.ID)
		notifyUsers(
			sellerIDs,
			"order.placed",
			fmt.Sprintf("New order #%d", ord.ID),
			"A buyer placed an order containing your product(s).",
			fmt.Sprintf("/orders/%d", ord.ID),
		)
		notifyRole(
			models.RoleOperations,
			"order.placed",
			fmt.Sprintf("Order #%d ready to pack", ord.ID),
			fmt.Sprintf("Paid order totaling $%.2f is waiting in the fulfillment queue.", ord.TotalAmount),
			"/ops",
		)
		if len(transitions) > 0 {
			notifyLowStockTransitions(transitions)
		}
	}(order, stockTransitions)

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{
		"message": "Order placed successfully and payment approved!",
		"order":   order,
	})
}

type SellerOrderEvent struct {
	ID        uint      `json:"id"`
	OrderID   uint      `json:"order_id"`
	Status    string    `json:"status"`
	Note      string    `json:"note"`
	CreatedAt time.Time `json:"created_at"`
}

// SellerOrderResponse intentionally omits buyer PII, shipping address, payment details,
// coupon codes, and full multi-vendor order totals.
type SellerOrderResponse struct {
	ID             uint               `json:"id"`
	CreatedAt      time.Time          `json:"created_at"`
	UpdatedAt      time.Time          `json:"updated_at"`
	Status         string             `json:"status"`
	SellerSubtotal float64            `json:"seller_subtotal"`
	TrackingNumber string             `json:"tracking_number"`
	PackedAt       *time.Time         `json:"packed_at"`
	ShippedAt      *time.Time         `json:"shipped_at"`
	DeliveredAt    *time.Time         `json:"delivered_at"`
	CancelledAt    *time.Time         `json:"cancelled_at"`
	RefundedAt     *time.Time         `json:"refunded_at"`
	Items          []models.OrderItem `json:"items"`
	StatusEvents   []SellerOrderEvent `json:"status_events,omitempty"`
}

type EnrichedOrderResponse struct {
	models.Order
	BuyerName       string                    `json:"buyer_name,omitempty"`
	BuyerEmail      string                    `json:"buyer_email,omitempty"`
	AssignedOpsName string                    `json:"assigned_ops_name,omitempty"`
	Items           []EnrichedOrderItemOutput `json:"items"`
}

type EnrichedOrderItemOutput struct {
	models.OrderItem
	SellerName string `json:"seller_name,omitempty"`
}

func enrichOrdersForStaff(orders []models.Order) []EnrichedOrderResponse {
	userIDSet := make(map[uint]bool)
	userIDs := make([]uint, 0)
	addUser := func(id uint) {
		if id > 0 && !userIDSet[id] {
			userIDSet[id] = true
			userIDs = append(userIDs, id)
		}
	}
	for _, o := range orders {
		addUser(o.BuyerID)
		if o.AssignedOpsID != nil {
			addUser(*o.AssignedOpsID)
		}
		for _, it := range o.Items {
			addUser(it.Product.SellerID)
		}
	}
	type userMeta struct {
		ID    uint
		Name  string
		Email string
	}
	metaByID := make(map[uint]userMeta, len(userIDs))
	if len(userIDs) > 0 {
		var rows []userMeta
		if err := database.DB.Unscoped().Model(&models.User{}).
			Select("id, name, email").
			Where("id IN ?", userIDs).
			Scan(&rows).Error; err == nil {
			for _, r := range rows {
				metaByID[r.ID] = r
			}
		}
	}

	out := make([]EnrichedOrderResponse, 0, len(orders))
	for _, o := range orders {
		buyer := metaByID[o.BuyerID]
		opsName := ""
		if o.AssignedOpsID != nil {
			opsName = metaByID[*o.AssignedOpsID].Name
		}
		items := make([]EnrichedOrderItemOutput, 0, len(o.Items))
		for _, it := range o.Items {
			items = append(items, EnrichedOrderItemOutput{
				OrderItem:  it,
				SellerName: metaByID[it.Product.SellerID].Name,
			})
		}
		out = append(out, EnrichedOrderResponse{
			Order:           o,
			BuyerName:       buyer.Name,
			BuyerEmail:      buyer.Email,
			AssignedOpsName: opsName,
			Items:           items,
		})
	}
	return out
}

func GetOrders(c *fiber.Ctx) error {
	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	page, limit, offset := parsePagination(c, 20, 100)
	statusFilter := strings.TrimSpace(c.Query("status"))
	if statusFilter != "" && !validOrderFilterStatuses[statusFilter] {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": "Invalid status filter. Allowed: Placed, Packed, Shipped, Delivered, Cancelled, Refunded, Failed",
		})
	}
	sortParam := strings.ToLower(strings.TrimSpace(c.Query("sort")))
	orderSQL := "orders.created_at DESC, orders.id DESC"
	if sortParam == "oldest" {
		orderSQL = "orders.created_at ASC, orders.id ASC"
	}

	if userRole == models.RoleSeller {
		baseQuery := database.DB.Model(&models.Order{}).
			Joins("JOIN order_items ON order_items.order_id = orders.id AND order_items.deleted_at IS NULL").
			Joins("JOIN products ON products.id = order_items.product_id").
			Where("products.seller_id = ?", userID)
		if statusFilter != "" {
			baseQuery = baseQuery.Where("orders.status = ?", statusFilter)
		}
		if searchRaw := strings.TrimSpace(c.Query("search")); searchRaw != "" {
			like := "%" + escapeLikePattern(searchRaw) + "%"
			cleanedID := strings.TrimPrefix(searchRaw, "#")
			if parsedID, parseErr := strconv.ParseUint(cleanedID, 10, 64); parseErr == nil && parsedID > 0 {
				baseQuery = baseQuery.Where(`orders.id = ? OR orders.tracking_number ILIKE ? ESCAPE '\' OR products.title ILIKE ? ESCAPE '\'`, uint(parsedID), like, like)
			} else {
				baseQuery = baseQuery.Where(`orders.tracking_number ILIKE ? ESCAPE '\' OR products.title ILIKE ? ESCAPE '\'`, like, like)
			}
		}

		var total int64
		if err := baseQuery.Session(&gorm.Session{}).Distinct("orders.id").Count(&total).Error; err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count seller orders"})
		}

		type orderIDRow struct {
			ID        uint
			CreatedAt time.Time
		}
		idRows := make([]orderIDRow, 0)
		if err := baseQuery.Session(&gorm.Session{}).
			Select("DISTINCT orders.id, orders.created_at").
			Order(orderSQL).
			Limit(limit).Offset(offset).
			Scan(&idRows).Error; err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch seller order IDs"})
		}

		ids := make([]uint, 0, len(idRows))
		for _, r := range idRows {
			ids = append(ids, r.ID)
		}

		items := make([]SellerOrderResponse, 0, len(ids))
		if len(ids) > 0 {
			orders := make([]models.Order, 0, len(ids))
			findOrder := "created_at DESC, id DESC"
			if sortParam == "oldest" {
				findOrder = "created_at ASC, id ASC"
			}
			if err := preloadOrderDetails(database.DB).
				Where("id IN ?", ids).
				Order(findOrder).
				Find(&orders).Error; err != nil {
				return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch seller orders"})
			}

			for _, order := range orders {
				scoped, ok := scopeOrderForSeller(order, userID)
				if ok {
					items = append(items, scoped)
				}
			}
		}

		return c.JSON(fiber.Map{
			"items": items,
			"total": total,
			"page":  page,
			"limit": limit,
		})
	}

	query := database.DB.Model(&models.Order{})
	if userRole == models.RoleBuyer {
		query = query.Where("orders.buyer_id = ?", userID)
	}
	if statusFilter != "" {
		query = query.Where("orders.status = ?", statusFilter)
	}
	if (userRole == models.RoleOperations || userRole == models.RoleAdmin) && strings.EqualFold(strings.TrimSpace(c.Query("assigned")), "me") {
		query = query.Where("orders.assigned_ops_id = ?", userID)
	}
	if userRole == models.RoleOperations || userRole == models.RoleAdmin {
		searchRaw := strings.TrimSpace(c.Query("search"))
		if searchRaw != "" {
			like := "%" + escapeLikePattern(searchRaw) + "%"
			cleanedID := strings.TrimPrefix(searchRaw, "#")
			if parsedID, parseErr := strconv.ParseUint(cleanedID, 10, 64); parseErr == nil && parsedID > 0 {
				query = query.Joins("LEFT JOIN users AS order_buyers ON order_buyers.id = orders.buyer_id").
					Where(`orders.id = ? OR orders.tracking_number ILIKE ? ESCAPE '\' OR order_buyers.name ILIKE ? ESCAPE '\' OR order_buyers.email ILIKE ? ESCAPE '\'`, uint(parsedID), like, like, like)
			} else {
				query = query.Joins("LEFT JOIN users AS order_buyers ON order_buyers.id = orders.buyer_id").
					Where(`orders.tracking_number ILIKE ? ESCAPE '\' OR order_buyers.name ILIKE ? ESCAPE '\' OR order_buyers.email ILIKE ? ESCAPE '\'`, like, like, like)
			}
		}
	}

	var total int64
	if err := query.Session(&gorm.Session{}).Distinct("orders.id").Count(&total).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count orders"})
	}

	orders := make([]models.Order, 0)
	if err := preloadOrderDetails(query.Session(&gorm.Session{})).
		Select("orders.*").
		Order(orderSQL).
		Limit(limit).Offset(offset).
		Find(&orders).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch orders"})
	}

	if userRole == models.RoleOperations || userRole == models.RoleAdmin {
		return c.JSON(fiber.Map{
			"items": enrichOrdersForStaff(orders),
			"total": total,
			"page":  page,
			"limit": limit,
		})
	}

	return c.JSON(fiber.Map{
		"items": orders,
		"total": total,
		"page":  page,
		"limit": limit,
	})
}

func ClaimOrder(c *fiber.Ctx) error {
	orderID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid order ID"})
	}
	actorID, actorRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var order models.Order
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&order, orderID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Order not found")
			}
			return err
		}
		switch order.Status {
		case "Delivered", "Cancelled", "Refunded", "Failed":
			return newHTTPError(fiber.StatusConflict, fmt.Sprintf("Cannot claim an order in %q status", order.Status))
		}
		if order.AssignedOpsID != nil && *order.AssignedOpsID != actorID && actorRole != models.RoleAdmin {
			return newHTTPError(fiber.StatusConflict, fmt.Sprintf("Order #%d is already assigned to another operator", order.ID))
		}
		return tx.Model(&order).Update("assigned_ops_id", actorID).Error
	})
	if err != nil {
		return respondHTTPError(c, err, "Failed to assign order")
	}
	return c.JSON(fiber.Map{
		"message":         "Order assigned to you",
		"order_id":        order.ID,
		"assigned_ops_id": actorID,
	})
}

const (
	maxTrackingNumberRunes = 100
	maxFulfillmentNoteRunes = 1000
)

func validateOrderTrackingAndNote(rawTracking, rawNote string) (string, string, error) {
	trackingNum := strings.TrimSpace(rawTracking)
	if utf8.RuneCountInString(trackingNum) > maxTrackingNumberRunes {
		return "", "", fmt.Errorf("tracking_number must be %d characters or fewer", maxTrackingNumberRunes)
	}
	note := strings.TrimSpace(rawNote)
	if utf8.RuneCountInString(note) > maxFulfillmentNoteRunes {
		return "", "", fmt.Errorf("note must be %d characters or fewer", maxFulfillmentNoteRunes)
	}
	return trackingNum, note, nil
}

type UpdateOrderStatusRequest struct {
	Status         string `json:"status"`
	TrackingNumber string `json:"tracking_number"`
	Note           string `json:"note"`
}

func GetOrderTracking(c *fiber.Ctx) error {
	orderID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid order ID"})
	}

	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var order models.Order
	if err := preloadOrderDetails(database.DB).First(&order, orderID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Order not found"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch order"})
	}

	if userRole == models.RoleBuyer && order.BuyerID != userID {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Unauthorized to view this order"})
	}

	if userRole == models.RoleSeller {
		scoped, ok := scopeOrderForSeller(order, userID)
		if !ok {
			return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Unauthorized to view this order"})
		}
		return c.JSON(scoped)
	}
	if userRole == models.RoleOperations || userRole == models.RoleAdmin {
		enriched := enrichOrdersForStaff([]models.Order{order})
		return c.JSON(enriched[0])
	}

	return c.JSON(order)
}

func UpdateOrderStatus(c *fiber.Ctx) error {
	orderID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid order ID"})
	}

	actorID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req UpdateOrderStatusRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}

	nextStatus := strings.TrimSpace(req.Status)
	allowedNext := map[string]string{
		"Placed":  "Packed",
		"Packed":  "Shipped",
		"Shipped": "Delivered",
	}

	validTargets := map[string]bool{
		"Packed":    true,
		"Shipped":   true,
		"Delivered": true,
	}
	if !validTargets[nextStatus] {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": "Invalid status. Allowed fulfillment statuses: Packed, Shipped, Delivered",
		})
	}

	trackingNum, validatedNote, validationErr := validateOrderTrackingAndNote(req.TrackingNumber, req.Note)
	if validationErr != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": validationErr.Error()})
	}

	var updatedOrder models.Order
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		var order models.Order
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&order, orderID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Order not found")
			}
			return err
		}

		expectedNext, canAdvance := allowedNext[order.Status]
		if !canAdvance {
			return newHTTPError(fiber.StatusConflict, fmt.Sprintf("Order in status %q cannot be updated", order.Status))
		}
		if nextStatus != expectedNext {
			return newHTTPError(
				fiber.StatusConflict,
				fmt.Sprintf("Invalid transition from %q to %q. Next valid status is %q", order.Status, nextStatus, expectedNext),
			)
		}

		now := time.Now()
		order.Status = nextStatus
		order.AssignedOpsID = &actorID

		if trackingNum != "" {
			order.TrackingNumber = trackingNum
		}

		switch nextStatus {
		case "Packed":
			order.PackedAt = &now
		case "Shipped":
			order.ShippedAt = &now
			if order.TrackingNumber == "" {
				order.TrackingNumber = generateMockRef("TRK")
			}
		case "Delivered":
			order.DeliveredAt = &now
		}

		if err := tx.Save(&order).Error; err != nil {
			return err
		}

		note := validatedNote
		if note == "" {
			note = fmt.Sprintf("Order marked as %s", nextStatus)
		}
		event := models.OrderStatusEvent{
			OrderID:   order.ID,
			Status:    nextStatus,
			ChangedBy: &actorID,
			Note:      note,
		}
		if err := tx.Create(&event).Error; err != nil {
			return err
		}

		if err := preloadOrderDetails(tx).First(&updatedOrder, order.ID).Error; err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		return respondHTTPError(c, err, "Failed to update order status")
	}

	go func(ord models.Order) {
		body := fmt.Sprintf("Your order moved to %s.", ord.Status)
		if ord.Status == "Shipped" && ord.TrackingNumber != "" {
			body = fmt.Sprintf("Your order shipped (TRK: %s).", ord.TrackingNumber)
		}
		notifyUsers(
			[]uint{ord.BuyerID},
			"order.status_changed",
			fmt.Sprintf("Order #%d: %s", ord.ID, ord.Status),
			body,
			fmt.Sprintf("/orders/%d", ord.ID),
		)
		notifyUsers(
			getOrderSellerIDs(ord.ID),
			"order.status_changed",
			fmt.Sprintf("Order #%d: %s", ord.ID, ord.Status),
			fmt.Sprintf("Fulfillment status updated to %s.", ord.Status),
			fmt.Sprintf("/orders/%d", ord.ID),
		)
	}(updatedOrder)

	return c.JSON(fiber.Map{
		"message": "Order status updated successfully",
		"order":   updatedOrder,
	})
}
