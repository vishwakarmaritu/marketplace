//go:build integration

package handlers

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/middleware"
	"github.com/vishwakarmaritu/marketplace/internal/models"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

const integrationJWTSecret = "integration-test-secret-key-at-least-32-chars"

func openTestPostgres(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set; skipping PostgreSQL integration test")
	}

	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("connect test postgres: %v", err)
	}
	if err := database.AutoMigrateSchemas(db); err != nil {
		t.Fatalf("auto migrate test postgres: %v", err)
	}
	if err := database.RunMigrations(db); err != nil {
		t.Fatalf("run SQL migrations: %v", err)
	}
	database.DB = db
	middleware.InitAuth(integrationJWTSecret, false)
	return db
}

func resetTestTables(t *testing.T, db *gorm.DB) {
	t.Helper()
	err := db.Exec(`
		TRUNCATE TABLE
			review_votes, reviews, order_status_events, payments, order_items,
			refund_requests, disputes, orders, cart_items, carts,
			wishlist_items, seller_alerts, notifications, shipping_addresses,
			coupons, products, users
		RESTART IDENTITY CASCADE
	`).Error
	if err != nil {
		t.Fatalf("truncate tables: %v", err)
	}
}

func signIntegrationJWT(t *testing.T, user models.User) string {
	t.Helper()
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"user_id":       user.ID,
		"role":          string(user.Role),
		"token_version": user.TokenVersion,
		"exp":           time.Now().Add(time.Hour).Unix(),
	})
	signed, err := tok.SignedString([]byte(integrationJWTSecret))
	if err != nil {
		t.Fatalf("sign jwt: %v", err)
	}
	return signed
}

func setupIntegrationApp() *fiber.App {
	app := fiber.New()
	api := app.Group("/api")
	api.Post("/orders/checkout", middleware.RequireRole(models.RoleBuyer), Checkout)
	api.Patch("/admin/refunds/:id", middleware.RequireRole(models.RoleAdmin), AdminProcessRefund)
	return app
}

func TestMigrationsIdempotentAndCheckConstraints(t *testing.T) {
	db := openTestPostgres(t)
	resetTestTables(t, db)

	// Re-running migrations must be a clean no-op.
	if err := database.RunMigrations(db); err != nil {
		t.Fatalf("second RunMigrations call failed: %v", err)
	}

	seller := models.User{Name: "S1", Email: "s1@example.com", Password: "hashed-password-placeholder", Role: models.RoleSeller, IsActive: true}
	if err := db.Create(&seller).Error; err != nil {
		t.Fatalf("create seller: %v", err)
	}

	// CHECK constraint: stock >= 0
	badStock := models.Product{Title: "Bad", Category: "General", Price: 10, Stock: -1, SellerID: seller.ID}
	if err := db.Create(&badStock).Error; err == nil {
		t.Fatal("expected CHECK constraint error for negative product stock")
	}

	// CHECK constraint: rating BETWEEN 1 AND 5
	good := models.Product{Title: "Handcrafted Ceramic Mug", Description: "Wheel-thrown stoneware mug for coffee lovers", Category: "Home", SKU: "HM-01", Price: 24, Stock: 5, SellerID: seller.ID}
	if err := db.Create(&good).Error; err != nil {
		t.Fatalf("create good product: %v", err)
	}
	buyer := models.User{Name: "B1", Email: "b1@example.com", Password: "hashed-password-placeholder", Role: models.RoleBuyer, IsActive: true}
	if err := db.Create(&buyer).Error; err != nil {
		t.Fatalf("create buyer: %v", err)
	}
	badReview := models.Review{ProductID: good.ID, BuyerID: buyer.ID, Rating: 6, Comment: "Invalid rating"}
	if err := db.Create(&badReview).Error; err == nil {
		t.Fatal("expected CHECK constraint error for rating > 5")
	}

	// GIN full-text search matches stemmed query ("ceramics mugs").
	var hits []models.Product
	err := db.Where(
		`to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, '') || ' ' || coalesce(category, '') || ' ' || coalesce(sku, '')) @@ websearch_to_tsquery('english', ?)`,
		"ceramics mugs",
	).Find(&hits).Error
	if err != nil {
		t.Fatalf("fts query failed: %v", err)
	}
	if len(hits) != 1 || hits[0].ID != good.ID {
		t.Fatalf("expected FTS to find product %d, got %+v", good.ID, hits)
	}
}

func TestConcurrentCheckoutLastUnitOfStock(t *testing.T) {
	db := openTestPostgres(t)
	resetTestTables(t, db)
	app := setupIntegrationApp()

	seller := models.User{Name: "Seller", Email: "seller@example.com", Password: "x", Role: models.RoleSeller, IsActive: true}
	if err := db.Create(&seller).Error; err != nil {
		t.Fatalf("create seller: %v", err)
	}
	product := models.Product{Title: "Last Item", Category: "Tech", Price: 100, Stock: 1, SellerID: seller.ID}
	if err := db.Create(&product).Error; err != nil {
		t.Fatalf("create product: %v", err)
	}

	const buyersCount = 10
	tokens := make([]string, buyersCount)
	for i := 0; i < buyersCount; i++ {
		buyer := models.User{Name: fmt.Sprintf("B%d", i), Email: fmt.Sprintf("b%d@example.com", i), Password: "x", Role: models.RoleBuyer, IsActive: true}
		if err := db.Create(&buyer).Error; err != nil {
			t.Fatalf("create buyer %d: %v", i, err)
		}
		cart := models.Cart{UserID: buyer.ID}
		if err := db.Create(&cart).Error; err != nil {
			t.Fatalf("create cart %d: %v", i, err)
		}
		if err := db.Create(&models.CartItem{CartID: cart.ID, ProductID: product.ID, Quantity: 1}).Error; err != nil {
			t.Fatalf("create cart item %d: %v", i, err)
		}
		tokens[i] = signIntegrationJWT(t, buyer)
	}

	var wg sync.WaitGroup
	statuses := make([]int, buyersCount)
	bodyBytes, _ := json.Marshal(map[string]string{
		"payment_method":   "card",
		"payment_card":     "1234-mock",
		"shipping_address": "100 Concurrency Ln, Test City",
	})

	for i := 0; i < buyersCount; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			req := httptest.NewRequest(http.MethodPost, "/api/orders/checkout", bytes.NewReader(bodyBytes))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Authorization", "Bearer "+tokens[idx])
			resp, err := app.Test(req, 10000)
			if err != nil {
				t.Errorf("buyer %d request failed: %v", idx, err)
				return
			}
			statuses[idx] = resp.StatusCode
		}(i)
	}
	wg.Wait()

	created := 0
	conflicts := 0
	for _, code := range statuses {
		switch code {
		case http.StatusCreated:
			created++
		case http.StatusConflict:
			conflicts++
		default:
			t.Errorf("unexpected status code %d in concurrent checkout", code)
		}
	}
	if created != 1 || conflicts != buyersCount-1 {
		t.Fatalf("expected 1 created and %d conflicts, got created=%d conflicts=%d (%v)", buyersCount-1, created, conflicts, statuses)
	}

	var refreshed models.Product
	if err := db.First(&refreshed, product.ID).Error; err != nil {
		t.Fatalf("reload product: %v", err)
	}
	if refreshed.Stock != 0 {
		t.Fatalf("expected stock == 0, got %d", refreshed.Stock)
	}
}

func TestIdempotentCheckoutReplay(t *testing.T) {
	db := openTestPostgres(t)
	resetTestTables(t, db)
	app := setupIntegrationApp()

	seller := models.User{Name: "Seller", Email: "seller@example.com", Password: "x", Role: models.RoleSeller, IsActive: true}
	buyer := models.User{Name: "Buyer", Email: "buyer@example.com", Password: "x", Role: models.RoleBuyer, IsActive: true}
	if err := db.Create(&seller).Error; err != nil {
		t.Fatalf("create seller: %v", err)
	}
	if err := db.Create(&buyer).Error; err != nil {
		t.Fatalf("create buyer: %v", err)
	}
	product := models.Product{Title: "Idempotent Mug", Category: "Home", Price: 30, Stock: 5, SellerID: seller.ID}
	if err := db.Create(&product).Error; err != nil {
		t.Fatalf("create product: %v", err)
	}
	cart := models.Cart{UserID: buyer.ID}
	if err := db.Create(&cart).Error; err != nil {
		t.Fatalf("create cart: %v", err)
	}
	if err := db.Create(&models.CartItem{CartID: cart.ID, ProductID: product.ID, Quantity: 2}).Error; err != nil {
		t.Fatalf("create cart item: %v", err)
	}

	token := signIntegrationJWT(t, buyer)
	bodyBytes, _ := json.Marshal(map[string]string{
		"payment_method":   "card",
		"payment_card":     "1234-mock",
		"shipping_address": "123 Replay St",
	})
	idemKey := "test-idem-key-abc-123"

	req1 := httptest.NewRequest(http.MethodPost, "/api/orders/checkout", bytes.NewReader(bodyBytes))
	req1.Header.Set("Content-Type", "application/json")
	req1.Header.Set("Authorization", "Bearer "+token)
	req1.Header.Set("Idempotency-Key", idemKey)
	resp1, err := app.Test(req1, 10000)
	if err != nil || resp1.StatusCode != http.StatusCreated {
		t.Fatalf("first checkout failed: status=%v err=%v", resp1.StatusCode, err)
	}
	var res1 struct {
		Order models.Order `json:"order"`
	}
	if err := json.NewDecoder(resp1.Body).Decode(&res1); err != nil {
		t.Fatalf("decode first order: %v", err)
	}

	// Replay with same key returns 200 and same order ID without touching stock.
	req2 := httptest.NewRequest(http.MethodPost, "/api/orders/checkout", bytes.NewReader(bodyBytes))
	req2.Header.Set("Content-Type", "application/json")
	req2.Header.Set("Authorization", "Bearer "+token)
	req2.Header.Set("Idempotency-Key", idemKey)
	resp2, err := app.Test(req2, 10000)
	if err != nil || resp2.StatusCode != http.StatusOK {
		t.Fatalf("replay checkout expected 200, got status=%v err=%v", resp2.StatusCode, err)
	}
	var res2 struct {
		Order    models.Order `json:"order"`
		Replayed bool         `json:"replayed"`
	}
	if err := json.NewDecoder(resp2.Body).Decode(&res2); err != nil {
		t.Fatalf("decode replay order: %v", err)
	}
	if !res2.Replayed || res2.Order.ID != res1.Order.ID {
		t.Fatalf("expected replayed order %d, got replayed=%v id=%d", res1.Order.ID, res2.Replayed, res2.Order.ID)
	}

	var refreshed models.Product
	if err := db.First(&refreshed, product.ID).Error; err != nil {
		t.Fatalf("reload product: %v", err)
	}
	if refreshed.Stock != 3 {
		t.Fatalf("expected stock == 3 after idempotent replay, got %d", refreshed.Stock)
	}
}

func TestConcurrentFinalCouponRedemption(t *testing.T) {
	db := openTestPostgres(t)
	resetTestTables(t, db)
	app := setupIntegrationApp()

	seller := models.User{Name: "Seller", Email: "seller@example.com", Password: "x", Role: models.RoleSeller, IsActive: true}
	if err := db.Create(&seller).Error; err != nil {
		t.Fatalf("create seller: %v", err)
	}
	product := models.Product{Title: "Lamp", Category: "Home", Price: 100, Stock: 20, SellerID: seller.ID}
	if err := db.Create(&product).Error; err != nil {
		t.Fatalf("create product: %v", err)
	}
	limit := 1
	coupon := models.Coupon{
		Code:         "ONCEONLY",
		DiscountType: "percent",
		Discount:     20,
		ExpiryDate:   time.Now().Add(24 * time.Hour),
		IsActive:     true,
		UsageLimit:   &limit,
	}
	if err := db.Create(&coupon).Error; err != nil {
		t.Fatalf("create coupon: %v", err)
	}

	const buyersCount = 5
	tokens := make([]string, buyersCount)
	for i := 0; i < buyersCount; i++ {
		buyer := models.User{Name: fmt.Sprintf("B%d", i), Email: fmt.Sprintf("cb%d@example.com", i), Password: "x", Role: models.RoleBuyer, IsActive: true}
		if err := db.Create(&buyer).Error; err != nil {
			t.Fatalf("create buyer %d: %v", i, err)
		}
		cart := models.Cart{UserID: buyer.ID}
		if err := db.Create(&cart).Error; err != nil {
			t.Fatalf("create cart %d: %v", i, err)
		}
		if err := db.Create(&models.CartItem{CartID: cart.ID, ProductID: product.ID, Quantity: 1}).Error; err != nil {
			t.Fatalf("create cart item %d: %v", i, err)
		}
		tokens[i] = signIntegrationJWT(t, buyer)
	}

	bodyBytes, _ := json.Marshal(map[string]string{
		"coupon_code":      "ONCEONLY",
		"payment_method":   "card",
		"payment_card":     "1234-mock",
		"shipping_address": "500 Coupon Rd",
	})
	var wg sync.WaitGroup
	statuses := make([]int, buyersCount)
	for i := 0; i < buyersCount; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			req := httptest.NewRequest(http.MethodPost, "/api/orders/checkout", bytes.NewReader(bodyBytes))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Authorization", "Bearer "+tokens[idx])
			resp, err := app.Test(req, 10000)
			if err != nil {
				t.Errorf("buyer %d request failed: %v", idx, err)
				return
			}
			statuses[idx] = resp.StatusCode
		}(i)
	}
	wg.Wait()

	created := 0
	for _, code := range statuses {
		if code == http.StatusCreated {
			created++
		}
	}
	if created != 1 {
		t.Fatalf("expected exactly 1 order to claim final coupon use, got %d (%v)", created, statuses)
	}

	var refreshed models.Coupon
	if err := db.First(&refreshed, coupon.ID).Error; err != nil {
		t.Fatalf("reload coupon: %v", err)
	}
	if refreshed.UsedCount != 1 {
		t.Fatalf("expected coupon used_count == 1, got %d", refreshed.UsedCount)
	}
}

func TestPartialRefundBlocksWholeOrderRestock(t *testing.T) {
	db := openTestPostgres(t)
	resetTestTables(t, db)
	app := setupIntegrationApp()

	seller := models.User{Name: "Seller", Email: "seller@example.com", Password: "x", Role: models.RoleSeller, IsActive: true}
	buyer := models.User{Name: "Buyer", Email: "buyer@example.com", Password: "x", Role: models.RoleBuyer, IsActive: true}
	admin := models.User{Name: "Admin", Email: "admin@example.com", Password: "x", Role: models.RoleAdmin, IsActive: true}
	for _, u := range []*models.User{&seller, &buyer, &admin} {
		if err := db.Create(u).Error; err != nil {
			t.Fatalf("create user %s: %v", u.Email, err)
		}
	}

	product := models.Product{Title: "Widget", Category: "General", Price: 100, Stock: 5, SellerID: seller.ID}
	if err := db.Create(&product).Error; err != nil {
		t.Fatalf("create product: %v", err)
	}
	order := models.Order{
		BuyerID:     buyer.ID,
		Status:      "Delivered",
		Subtotal:    100,
		TotalAmount: 100,
		Items:       []models.OrderItem{{ProductID: product.ID, Quantity: 2, Price: 50}},
	}
	if err := db.Create(&order).Error; err != nil {
		t.Fatalf("create order: %v", err)
	}
	if err := db.Create(&models.Payment{OrderID: order.ID, Method: "card", Status: "Approved", Reference: "CARD-1", Amount: 100}).Error; err != nil {
		t.Fatalf("create payment: %v", err)
	}
	partial := models.RefundRequest{
		OrderID: order.ID,
		BuyerID: buyer.ID,
		Type:    "refund",
		Amount:  25,
		Reason:  "Minor cosmetic scratch",
		Status:  "Requested",
	}
	if err := db.Create(&partial).Error; err != nil {
		t.Fatalf("create partial refund: %v", err)
	}

	adminTok := signIntegrationJWT(t, admin)
	bodyBytes, _ := json.Marshal(map[string]interface{}{
		"status":        "Processed",
		"restock_items": true,
		"admin_note":    "Attempt restock on partial refund",
	})
	req := httptest.NewRequest(http.MethodPatch, fmt.Sprintf("/api/admin/refunds/%d", partial.ID), bytes.NewReader(bodyBytes))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+adminTok)
	resp, err := app.Test(req, 10000)
	if err != nil || resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 rejecting whole-order restock on partial refund, got status=%v err=%v", resp.StatusCode, err)
	}

	var refreshed models.Product
	if err := db.First(&refreshed, product.ID).Error; err != nil {
		t.Fatalf("reload product: %v", err)
	}
	if refreshed.Stock != 5 {
		t.Fatalf("expected stock unchanged at 5, got %d", refreshed.Stock)
	}
}
