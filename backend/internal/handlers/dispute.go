package handlers

import (
	"errors"
	"fmt"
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

type DisputeRequest struct {
	Reason string `json:"reason"`
}

type DisputeSummary struct {
	ID             uint      `json:"id"`
	OrderID        uint      `json:"order_id"`
	BuyerID        uint      `json:"buyer_id"`
	BuyerName      string    `json:"buyer_name,omitempty"`
	OrderStatus    string    `json:"order_status"`
	OrderTotal     float64   `json:"order_total"`
	Reason         string    `json:"reason"`
	Status         string    `json:"status"`
	SellerResponse string    `json:"seller_response"`
	AdminResponse  string    `json:"admin_response"`
	CreatedAt      time.Time `json:"created_at"`
	UpdatedAt      time.Time `json:"updated_at"`
}

// SellerDisputeSummary omits buyer PII and multi-vendor order totals.
type SellerDisputeSummary struct {
	ID             uint      `json:"id"`
	OrderID        uint      `json:"order_id"`
	OrderStatus    string    `json:"order_status"`
	Reason         string    `json:"reason"`
	Status         string    `json:"status"`
	SellerResponse string    `json:"seller_response"`
	AdminResponse  string    `json:"admin_response"`
	CreatedAt      time.Time `json:"created_at"`
	UpdatedAt      time.Time `json:"updated_at"`
}

type SellerDisputeReplyRequest struct {
	Response string `json:"response"`
}

func RaiseDispute(c *fiber.Ctx) error {
	orderID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid order ID"})
	}

	buyerID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req DisputeRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}

	reason := strings.TrimSpace(req.Reason)
	if reason == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Dispute reason is required"})
	}
	if utf8.RuneCountInString(reason) > maxReasonRunes {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": fmt.Sprintf("Dispute reason must be %d characters or fewer", maxReasonRunes),
		})
	}

	var dispute models.Dispute
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		var order models.Order
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&order, orderID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Order not found")
			}
			return err
		}
		if order.BuyerID != buyerID {
			return newHTTPError(fiber.StatusForbidden, "Unauthorized to dispute this order")
		}
		if order.Status == "Failed" || order.Status == "Cancelled" {
			return newHTTPError(fiber.StatusBadRequest, "Cannot raise a dispute on a failed or cancelled order")
		}

		var activeCount int64
		if err := tx.Model(&models.Dispute{}).
			Where("order_id = ? AND buyer_id = ? AND status IN ?", orderID, buyerID, []string{"Open", "Under Review"}).
			Count(&activeCount).Error; err != nil {
			return err
		}
		if activeCount > 0 {
			return newHTTPError(fiber.StatusConflict, "An active dispute already exists for this order")
		}

		dispute = models.Dispute{
			OrderID: orderID,
			BuyerID: buyerID,
			Reason:  reason,
			Status:  "Open",
		}
		if err := tx.Create(&dispute).Error; err != nil {
			if isUniqueViolation(err) {
				return newHTTPError(fiber.StatusConflict, "An active dispute already exists for this order")
			}
			return err
		}
		return nil
	})
	if err != nil {
		return respondHTTPError(c, err, "Failed to create dispute")
	}

	go func(d models.Dispute) {
		notifyRole(
			models.RoleAdmin,
			"dispute.opened",
			fmt.Sprintf("New dispute: Order #%d", d.OrderID),
			fmt.Sprintf("Dispute #%d opened — %s", d.ID, clipText(d.Reason, 160)),
			"/admin",
		)
		notifyUsers(
			getOrderSellerIDs(d.OrderID),
			"dispute.opened",
			fmt.Sprintf("Dispute on Order #%d", d.OrderID),
			"A buyer opened a dispute for an order containing your item(s). You can respond in Seller Dashboard -> Disputes.",
			"/dashboard",
		)
	}(dispute)

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{
		"message": "Dispute raised successfully",
		"dispute": dispute,
	})
}

func GetMyDisputes(c *fiber.Ctx) error {
	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	page, limit, offset := parsePagination(c, 20, 100)

	if userRole == models.RoleSeller {
		baseQuery := database.DB.Table("disputes").
			Joins("LEFT JOIN orders ON orders.id = disputes.order_id").
			Joins("JOIN order_items ON order_items.order_id = disputes.order_id AND order_items.deleted_at IS NULL").
			Joins("JOIN products ON products.id = order_items.product_id").
			Where("products.seller_id = ? AND disputes.deleted_at IS NULL", userID)

		var total int64
		if err := baseQuery.Session(&gorm.Session{}).Distinct("disputes.id").Count(&total).Error; err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count disputes"})
		}

		disputes := make([]SellerDisputeSummary, 0)
		if err := baseQuery.Session(&gorm.Session{}).
			Select("DISTINCT disputes.id, disputes.order_id, COALESCE(orders.status, '') AS order_status, disputes.reason, disputes.status, disputes.seller_response, disputes.admin_response, disputes.created_at, disputes.updated_at").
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

	baseQuery := database.DB.Table("disputes").
		Joins("LEFT JOIN orders ON orders.id = disputes.order_id").
		Where("disputes.buyer_id = ? AND disputes.deleted_at IS NULL", userID)

	var total int64
	if err := baseQuery.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count disputes"})
	}

	disputes := make([]DisputeSummary, 0)
	if err := baseQuery.Session(&gorm.Session{}).
		Select("disputes.id, disputes.order_id, disputes.buyer_id, COALESCE(orders.status, '') AS order_status, COALESCE(orders.total_amount, 0) AS order_total, disputes.reason, disputes.status, disputes.seller_response, disputes.admin_response, disputes.created_at, disputes.updated_at").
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

func SellerRespondDispute(c *fiber.Ctx) error {
	disputeID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid dispute ID"})
	}

	sellerID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req SellerDisputeReplyRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}
	reply := strings.TrimSpace(req.Response)
	if reply == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Seller response is required"})
	}
	if utf8.RuneCountInString(reply) > 1000 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Seller response must be 1000 characters or fewer"})
	}

	var dispute models.Dispute
	if err := database.DB.First(&dispute, disputeID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Dispute not found"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch dispute"})
	}

	var ownsItemCount int64
	if err := database.DB.Table("order_items").
		Joins("JOIN products ON products.id = order_items.product_id").
		Where("order_items.order_id = ? AND products.seller_id = ? AND order_items.deleted_at IS NULL", dispute.OrderID, sellerID).
		Count(&ownsItemCount).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to verify dispute scope"})
	}
	if ownsItemCount == 0 {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Forbidden: This dispute does not involve your products"})
	}
	if dispute.Status == "Resolved" || dispute.Status == "Rejected" {
		return c.Status(fiber.StatusConflict).JSON(fiber.Map{"error": "Cannot respond to a closed dispute"})
	}

	dispute.SellerResponse = reply
	if err := database.DB.Model(&dispute).Update("seller_response", reply).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to save seller response"})
	}

	go func(d models.Dispute) {
		notifyRole(
			models.RoleAdmin,
			"dispute.seller_replied",
			fmt.Sprintf("Seller replied: Dispute #%d", d.ID),
			fmt.Sprintf("Order #%d — %s", d.OrderID, clipText(d.SellerResponse, 160)),
			"/admin",
		)
	}(dispute)

	var orderStatus string
	_ = database.DB.Model(&models.Order{}).Select("status").Where("id = ?", dispute.OrderID).Scan(&orderStatus).Error

	return c.JSON(fiber.Map{
		"message": "Seller response submitted",
		"dispute": SellerDisputeSummary{
			ID:             dispute.ID,
			OrderID:        dispute.OrderID,
			OrderStatus:    orderStatus,
			Reason:         dispute.Reason,
			Status:         dispute.Status,
			SellerResponse: dispute.SellerResponse,
			AdminResponse:  dispute.AdminResponse,
			CreatedAt:      dispute.CreatedAt,
			UpdatedAt:      dispute.UpdatedAt,
		},
	})
}
