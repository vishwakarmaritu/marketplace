package routes

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"github.com/vishwakarmaritu/marketplace/internal/config"
	"github.com/vishwakarmaritu/marketplace/internal/handlers"
	"github.com/vishwakarmaritu/marketplace/internal/middleware"
	"github.com/vishwakarmaritu/marketplace/internal/models"
)

const testJWTSecret = "route-integration-test-secret-key-32-chars-min"

func makeTestToken(t *testing.T, userID uint, role models.Role) string {
	t.Helper()
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"user_id": userID,
		"role":    string(role),
		"exp":     time.Now().Add(time.Hour).Unix(),
	})
	signed, err := tok.SignedString([]byte(testJWTSecret))
	if err != nil {
		t.Fatalf("failed to sign token: %v", err)
	}
	return signed
}

func setupRouteTestApp(t *testing.T) *fiber.App {
	t.Helper()
	middleware.InitAuth(testJWTSecret, false)
	handlers.InitAI(&config.Config{AIProvider: "local"})
	users := map[uint]*middleware.AuthUserStatus{
		1: {Role: models.RoleBuyer, IsActive: true},
		2: {Role: models.RoleSeller, IsActive: true},
		3: {Role: models.RoleOperations, IsActive: true},
		4: {Role: models.RoleAdmin, IsActive: true},
	}
	middleware.SetUserLookup(func(userID uint) (*middleware.AuthUserStatus, error) {
		u, ok := users[userID]
		if !ok {
			return nil, nil
		}
		cp := *u
		return &cp, nil
	})
	t.Cleanup(func() { middleware.SetUserLookup(nil) })

	app := fiber.New()
	RegisterRoutes(app)
	return app
}

func TestPublicHealthAndAIStatusRoutes(t *testing.T) {
	app := setupRouteTestApp(t)

	resp, err := app.Test(httptest.NewRequest(http.MethodGet, "/api/health", nil))
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("expected /api/health 200, got status=%d err=%v", resp.StatusCode, err)
	}

	resp, err = app.Test(httptest.NewRequest(http.MethodGet, "/api/readyz", nil))
	if err != nil || resp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("expected /api/readyz 503 when DB uninitialized, got status=%d err=%v", resp.StatusCode, err)
	}

	resp, err = app.Test(httptest.NewRequest(http.MethodGet, "/api/ai/status", nil))
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("expected /api/ai/status 200, got status=%d err=%v", resp.StatusCode, err)
	}
	var body struct {
		Enabled bool   `json:"enabled"`
		Mode    string `json:"mode"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if !body.Enabled || body.Mode != "local_fallback" {
		t.Fatalf("unexpected /api/ai/status payload: %+v", body)
	}
}

func TestRouteRBACMatrix(t *testing.T) {
	app := setupRouteTestApp(t)
	buyerTok := "Bearer " + makeTestToken(t, 1, models.RoleBuyer)
	sellerTok := "Bearer " + makeTestToken(t, 2, models.RoleSeller)
	opsTok := "Bearer " + makeTestToken(t, 3, models.RoleOperations)

	cases := []struct {
		method string
		path   string
		auth   string
		want   int
	}{
		// Unauthenticated blocked
		{http.MethodGet, "/api/cart", "", http.StatusUnauthorized},
		{http.MethodGet, "/api/addresses", "", http.StatusUnauthorized},
		{http.MethodPost, "/api/wishlist/share", "", http.StatusUnauthorized},
		{http.MethodGet, "/api/analytics/export", "", http.StatusUnauthorized},
		// Wrong roles blocked with 403
		{http.MethodGet, "/api/coupons", buyerTok, http.StatusForbidden},
		{http.MethodGet, "/api/admin/users", sellerTok, http.StatusForbidden},
		{http.MethodGet, "/api/admin/users", opsTok, http.StatusForbidden},
		{http.MethodPost, "/api/products", buyerTok, http.StatusForbidden},
		{http.MethodPost, "/api/orders/1/claim", buyerTok, http.StatusForbidden},
		{http.MethodPost, "/api/orders/1/claim", sellerTok, http.StatusForbidden},
		{http.MethodPost, "/api/disputes/1/seller-response", buyerTok, http.StatusForbidden},
		{http.MethodPost, "/api/products/1/reviews/1/reply", buyerTok, http.StatusForbidden},
		{http.MethodGet, "/api/analytics/export", buyerTok, http.StatusForbidden},
		{http.MethodGet, "/api/wishlist", sellerTok, http.StatusForbidden},
		// Validation guard before DB access on authorized roles
		{http.MethodPatch, "/api/orders/not-a-number/status", opsTok, http.StatusBadRequest},
		{http.MethodPost, "/api/orders/not-a-number/claim", opsTok, http.StatusBadRequest},
		{http.MethodPost, "/api/disputes/0/seller-response", sellerTok, http.StatusBadRequest},
		{http.MethodPost, "/api/products/1/reviews/0/reply", sellerTok, http.StatusBadRequest},
		{http.MethodPost, "/api/products/1/reviews/0/helpful", buyerTok, http.StatusBadRequest},
		{http.MethodGet, "/api/wishlist/shared/short", "", http.StatusNotFound},
		{http.MethodGet, "/api/analytics/export?start_date=2026-12-10&end_date=2026-12-01", sellerTok, http.StatusBadRequest},
	}

	for _, tc := range cases {
		req := httptest.NewRequest(tc.method, tc.path, nil)
		if tc.auth != "" {
			req.Header.Set("Authorization", tc.auth)
		}
		resp, err := app.Test(req)
		if err != nil {
			t.Fatalf("%s %s failed: %v", tc.method, tc.path, err)
		}
		if resp.StatusCode != tc.want {
			t.Errorf("%s %s (auth=%v) got %d want %d", tc.method, tc.path, tc.auth != "", resp.StatusCode, tc.want)
		}
	}
}
