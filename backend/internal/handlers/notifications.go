package handlers

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/gofiber/contrib/websocket"
	"github.com/gofiber/fiber/v2"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/middleware"
	"github.com/vishwakarmaritu/marketplace/internal/models"
	"gorm.io/gorm"
)

const (
	wsWriteWait  = 10 * time.Second
	wsPongWait   = 60 * time.Second
	wsPingPeriod = 30 * time.Second
	wsSendBuffer = 32
)

type wsClient struct {
	userID       uint
	tokenVersion int
	role         models.Role
	conn         *websocket.Conn
	send         chan []byte
}

type NotificationHub struct {
	mu      sync.RWMutex
	clients map[uint]map[*wsClient]struct{}
}

func newNotificationHub() *NotificationHub {
	return &NotificationHub{
		clients: make(map[uint]map[*wsClient]struct{}),
	}
}

func (h *NotificationHub) register(client *wsClient) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.clients[client.userID] == nil {
		h.clients[client.userID] = make(map[*wsClient]struct{})
	}
	h.clients[client.userID][client] = struct{}{}
}

func (h *NotificationHub) unregister(client *wsClient) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if set, ok := h.clients[client.userID]; ok {
		if _, exists := set[client]; exists {
			delete(set, client)
			close(client.send)
		}
		if len(set) == 0 {
			delete(h.clients, client.userID)
		}
	}
}

func (h *NotificationHub) broadcastJSON(userID uint, payload interface{}) {
	data, err := json.Marshal(payload)
	if err != nil {
		return
	}

	h.mu.RLock()
	defer h.mu.RUnlock()
	set := h.clients[userID]
	for client := range set {
		select {
		case client.send <- data:
		default:
			// Drop slow client messages rather than blocking HTTP request paths.
		}
	}
}

func (h *NotificationHub) ConnectedUsersCount() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.clients)
}

func (h *NotificationHub) disconnectUser(userID uint) {
	h.mu.Lock()
	set := h.clients[userID]
	delete(h.clients, userID)
	conns := make([]*wsClient, 0, len(set))
	for client := range set {
		close(client.send)
		conns = append(conns, client)
	}
	h.mu.Unlock()

	for _, client := range conns {
		if client.conn != nil {
			_ = client.conn.Close()
		}
	}
}

func isUserSessionValidForWS(userID uint, tokenVersion int, role models.Role) bool {
	if database.DB == nil {
		return true
	}
	var user models.User
	if err := database.DB.Select("id, is_active, token_version, role").First(&user, userID).Error; err != nil {
		return false
	}
	if !user.IsActive || user.TokenVersion != tokenVersion {
		return false
	}
	if role != "" && user.Role != role {
		return false
	}
	return true
}

var (
	notificationHub       = newNotificationHub()
	allowedWSOrigins      = map[string]bool{}
	allowedWSOriginsMutex sync.RWMutex
)

func InitNotifications(frontendOrigins string) {
	allowedWSOriginsMutex.Lock()
	defer allowedWSOriginsMutex.Unlock()
	allowedWSOrigins = make(map[string]bool)
	for _, raw := range strings.Split(frontendOrigins, ",") {
		normalized := strings.ToLower(strings.TrimRight(strings.TrimSpace(raw), "/"))
		if normalized != "" {
			allowedWSOrigins[normalized] = true
		}
	}
}

func isAllowedWSOrigin(origin string) bool {
	trimmed := strings.ToLower(strings.TrimRight(strings.TrimSpace(origin), "/"))
	if trimmed == "" {
		return true
	}
	allowedWSOriginsMutex.RLock()
	defer allowedWSOriginsMutex.RUnlock()
	if len(allowedWSOrigins) == 0 {
		return true
	}
	return allowedWSOrigins[trimmed]
}

func WSUpgradeGuard(c *fiber.Ctx) error {
	if !websocket.IsWebSocketUpgrade(c) {
		return c.Status(fiber.StatusUpgradeRequired).JSON(fiber.Map{"error": "WebSocket upgrade required"})
	}
	if !isAllowedWSOrigin(c.Get("Origin")) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Origin not allowed for WebSocket connection"})
	}
	return c.Next()
}

func HandleNotificationsWS(conn *websocket.Conn) {
	uidVal, ok := conn.Locals("userID").(uint)
	if !ok || uidVal == 0 {
		_ = conn.Close()
		return
	}
	tvVal, _ := conn.Locals("tokenVersion").(int)
	roleVal, _ := conn.Locals("userRole").(models.Role)

	client := &wsClient{
		userID:       uidVal,
		tokenVersion: tvVal,
		role:         roleVal,
		conn:         conn,
		send:         make(chan []byte, wsSendBuffer),
	}
	// Enqueue the initial hello frame before registering the client so disconnectUser
	// cannot race and close client.send while this goroutine writes to it.
	if hello, err := json.Marshal(fiber.Map{"event": "connected", "user_id": uidVal}); err == nil {
		client.send <- hello
	}
	notificationHub.register(client)
	defer notificationHub.unregister(client)

	conn.SetReadLimit(512)
	_ = conn.SetReadDeadline(time.Now().Add(wsPongWait))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(wsPongWait))
	})

	done := make(chan struct{})
	go func() {
		ticker := time.NewTicker(wsPingPeriod)
		defer ticker.Stop()
		defer close(done)
		for {
			select {
			case msg, open := <-client.send:
				_ = conn.SetWriteDeadline(time.Now().Add(wsWriteWait))
				if !open {
					_ = conn.WriteMessage(websocket.CloseMessage, []byte{})
					return
				}
				if err := conn.WriteMessage(websocket.TextMessage, msg); err != nil {
					return
				}
			case <-ticker.C:
				if !isUserSessionValidForWS(uidVal, client.tokenVersion, client.role) {
					_ = conn.Close()
					return
				}
				_ = conn.SetWriteDeadline(time.Now().Add(wsWriteWait))
				if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
					return
				}
			}
		}
	}()

	for {
		if _, _, err := conn.ReadMessage(); err != nil {
			break
		}
	}
	notificationHub.unregister(client)
	<-done
}

func notifyUsers(userIDs []uint, nType, title, body, link string) {
	if database.DB == nil {
		return
	}
	seen := make(map[uint]bool, len(userIDs))
	for _, uid := range userIDs {
		if uid == 0 || seen[uid] {
			continue
		}
		seen[uid] = true
		n := models.Notification{
			UserID: uid,
			Type:   nType,
			Title:  title,
			Body:   body,
			Link:   link,
			IsRead: false,
		}
		if err := database.DB.Create(&n).Error; err != nil {
			log.Printf("Failed to persist notification for user %d: %v", uid, err)
			continue
		}
		notificationHub.broadcastJSON(uid, fiber.Map{
			"event":        "notification",
			"notification": n,
		})
	}
}

func notifyRole(role models.Role, nType, title, body, link string) {
	if database.DB == nil {
		return
	}
	var ids []uint
	if err := database.DB.Model(&models.User{}).
		Where("role = ? AND is_active = ?", role, true).
		Pluck("id", &ids).Error; err != nil {
		return
	}
	notifyUsers(ids, nType, title, body, link)
}

func getOrderSellerIDs(orderID uint) []uint {
	if database.DB == nil || orderID == 0 {
		return nil
	}
	var ids []uint
	_ = database.DB.Table("order_items").
		Select("DISTINCT products.seller_id").
		Joins("JOIN products ON products.id = order_items.product_id").
		Where("order_items.order_id = ? AND order_items.deleted_at IS NULL", orderID).
		Pluck("products.seller_id", &ids).Error
	return ids
}

type stockAlertTransition struct {
	Product   models.Product
	AlertType string
}

func notifyLowStockTransitions(transitions []stockAlertTransition) {
	if database.DB == nil || len(transitions) == 0 {
		return
	}
	for _, tr := range transitions {
		p := tr.Product
		nType := "stock.low"
		title := fmt.Sprintf("Low stock: %s", p.Title)
		if tr.AlertType == "out_of_stock" {
			nType = "stock.out"
			title = fmt.Sprintf("Out of stock: %s", p.Title)
		}
		body := buildStockAlertMessage(p.Title, p.Stock, p.LowStockThreshold, tr.AlertType)
		notifyUsers([]uint{p.SellerID}, nType, title, body, "/dashboard?tab=alerts")
	}
}

func GetNotifications(c *fiber.Ctx) error {
	userID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var unreadCount int64
	if err := database.DB.Model(&models.Notification{}).
		Where("user_id = ? AND is_read = ?", userID, false).
		Count(&unreadCount).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count notifications"})
	}

	items := make([]models.Notification, 0)
	if err := database.DB.Where("user_id = ?", userID).
		Order("created_at DESC, id DESC").
		Limit(30).
		Find(&items).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch notifications"})
	}

	return c.JSON(fiber.Map{
		"items":        items,
		"unread_count": unreadCount,
	})
}

func MarkNotificationRead(c *fiber.Ctx) error {
	notifID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid notification ID"})
	}

	userID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var notif models.Notification
	if err := database.DB.Where("id = ? AND user_id = ?", notifID, userID).First(&notif).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Notification not found"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch notification"})
	}

	if err := database.DB.Model(&notif).Update("is_read", true).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to mark notification as read"})
	}
	notif.IsRead = true
	return c.JSON(fiber.Map{"notification": notif})
}

func MarkAllNotificationsRead(c *fiber.Ctx) error {
	userID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	res := database.DB.Model(&models.Notification{}).
		Where("user_id = ? AND is_read = ?", userID, false).
		Update("is_read", true)
	if res.Error != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to mark notifications as read"})
	}

	return c.JSON(fiber.Map{
		"message": "All notifications marked as read",
		"updated": res.RowsAffected,
	})
}
