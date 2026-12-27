package middleware

import (
	"crypto/rand"
	"crypto/rsa"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"github.com/vishwakarmaritu/marketplace/internal/models"
)

const testSecret = "unit-test-secret-key-at-least-32-chars-long"

func makeHS256Token(t *testing.T, secret string, userID uint, role models.Role, exp time.Time) string {
	t.Helper()
	claims := jwt.MapClaims{
		"user_id": userID,
		"role":    string(role),
		"exp":     exp.Unix(),
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := tok.SignedString([]byte(secret))
	if err != nil {
		t.Fatalf("failed to sign token: %v", err)
	}
	return signed
}

func setMockUsers(t *testing.T, users map[uint]*AuthUserStatus) {
	t.Helper()
	SetUserLookup(func(userID uint) (*AuthUserStatus, error) {
		u, ok := users[userID]
		if !ok {
			return nil, nil
		}
		copyVal := *u
		return &copyVal, nil
	})
	t.Cleanup(func() { SetUserLookup(nil) })
}

func setupTestApp(t *testing.T, users map[uint]*AuthUserStatus) *fiber.App {
	t.Helper()
	InitAuth(testSecret, false)
	setMockUsers(t, users)
	app := fiber.New()
	app.Get("/ops", RequireRole(models.RoleOperations, models.RoleAdmin), func(c *fiber.Ctx) error {
		id, role, err := GetAuthUser(c)
		if err != nil {
			return c.Status(500).SendString(err.Error())
		}
		return c.JSON(fiber.Map{"user_id": id, "role": string(role)})
	})
	app.Get("/opt", OptionalAuth(), func(c *fiber.Ctx) error {
		id, role, err := GetAuthUser(c)
		if err != nil {
			return c.JSON(fiber.Map{"anonymous": true})
		}
		return c.JSON(fiber.Map{"anonymous": false, "user_id": id, "role": string(role)})
	})
	return app
}

func TestRequireRole_BearerAndCookie(t *testing.T) {
	app := setupTestApp(t, map[uint]*AuthUserStatus{
		42: {Role: models.RoleOperations, IsActive: true},
		9:  {Role: models.RoleBuyer, IsActive: true},
	})
	valid := makeHS256Token(t, testSecret, 42, models.RoleOperations, time.Now().Add(time.Hour))

	// Missing token -> 401
	req := httptest.NewRequest(http.MethodGet, "/ops", nil)
	resp, err := app.Test(req)
	if err != nil {
		t.Fatalf("app.Test failed: %v", err)
	}
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for missing token, got %d", resp.StatusCode)
	}

	// Valid Bearer token -> 200
	req = httptest.NewRequest(http.MethodGet, "/ops", nil)
	req.Header.Set("Authorization", "Bearer "+valid)
	resp, err = app.Test(req)
	if err != nil {
		t.Fatalf("app.Test failed: %v", err)
	}
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for valid Bearer token, got %d", resp.StatusCode)
	}

	// Valid HttpOnly cookie -> 200
	req = httptest.NewRequest(http.MethodGet, "/ops", nil)
	req.AddCookie(&http.Cookie{Name: AuthCookieName, Value: valid})
	resp, err = app.Test(req)
	if err != nil {
		t.Fatalf("app.Test failed: %v", err)
	}
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for valid cookie token, got %d", resp.StatusCode)
	}

	// Wrong role -> 403
	buyerTok := makeHS256Token(t, testSecret, 9, models.RoleBuyer, time.Now().Add(time.Hour))
	req = httptest.NewRequest(http.MethodGet, "/ops", nil)
	req.Header.Set("Authorization", "Bearer "+buyerTok)
	resp, err = app.Test(req)
	if err != nil {
		t.Fatalf("app.Test failed: %v", err)
	}
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for wrong role, got %d", resp.StatusCode)
	}
}

func TestRequireRole_RejectsBadSecretExpiredAndAlgConfusion(t *testing.T) {
	app := setupTestApp(t, map[uint]*AuthUserStatus{
		1: {Role: models.RoleAdmin, IsActive: true},
	})

	// Wrong secret
	wrong := makeHS256Token(t, "different-secret-key-at-least-32-chars", 1, models.RoleAdmin, time.Now().Add(time.Hour))
	req := httptest.NewRequest(http.MethodGet, "/ops", nil)
	req.Header.Set("Authorization", "Bearer "+wrong)
	if resp, err := app.Test(req); err != nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for wrong secret, got status=%d err=%v", resp.StatusCode, err)
	}

	// Expired token
	expired := makeHS256Token(t, testSecret, 1, models.RoleAdmin, time.Now().Add(-time.Minute))
	req = httptest.NewRequest(http.MethodGet, "/ops", nil)
	req.Header.Set("Authorization", "Bearer "+expired)
	if resp, err := app.Test(req); err != nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for expired token, got status=%d err=%v", resp.StatusCode, err)
	}

	// RS256 token (algorithm confusion attempt)
	rsaKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("failed to generate RSA key: %v", err)
	}
	rsTok := jwt.NewWithClaims(jwt.SigningMethodRS256, jwt.MapClaims{
		"user_id": 1,
		"role":    string(models.RoleAdmin),
		"exp":     time.Now().Add(time.Hour).Unix(),
	})
	rsSigned, err := rsTok.SignedString(rsaKey)
	if err != nil {
		t.Fatalf("failed to sign RS256 token: %v", err)
	}
	req = httptest.NewRequest(http.MethodGet, "/ops", nil)
	req.Header.Set("Authorization", "Bearer "+rsSigned)
	if resp, err := app.Test(req); err != nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for RS256 token, got status=%d err=%v", resp.StatusCode, err)
	}
}

func TestRequireRole_EnforcesLiveUserState(t *testing.T) {
	app := setupTestApp(t, map[uint]*AuthUserStatus{
		10: {Role: models.RoleAdmin, IsActive: false},     // deactivated
		11: {Role: models.RoleBuyer, IsActive: true},      // demoted from admin
		12: {Role: models.RoleOperations, IsActive: true}, // promoted from buyer
	})

	// Deactivated user -> 403
	deactivatedTok := makeHS256Token(t, testSecret, 10, models.RoleAdmin, time.Now().Add(time.Hour))
	req := httptest.NewRequest(http.MethodGet, "/ops", nil)
	req.Header.Set("Authorization", "Bearer "+deactivatedTok)
	if resp, err := app.Test(req); err != nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for deactivated user, got status=%d err=%v", resp.StatusCode, err)
	}

	// Deleted/missing user -> 401
	deletedTok := makeHS256Token(t, testSecret, 999, models.RoleAdmin, time.Now().Add(time.Hour))
	req = httptest.NewRequest(http.MethodGet, "/ops", nil)
	req.Header.Set("Authorization", "Bearer "+deletedTok)
	if resp, err := app.Test(req); err != nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for deleted user, got status=%d err=%v", resp.StatusCode, err)
	}

	// Demoted user (stale admin JWT, DB says buyer) -> 403
	demotedTok := makeHS256Token(t, testSecret, 11, models.RoleAdmin, time.Now().Add(time.Hour))
	req = httptest.NewRequest(http.MethodGet, "/ops", nil)
	req.Header.Set("Authorization", "Bearer "+demotedTok)
	if resp, err := app.Test(req); err != nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for demoted user, got status=%d err=%v", resp.StatusCode, err)
	}

	// Promoted user (stale buyer JWT, DB says operations) -> 200 with live role
	promotedTok := makeHS256Token(t, testSecret, 12, models.RoleBuyer, time.Now().Add(time.Hour))
	req = httptest.NewRequest(http.MethodGet, "/ops", nil)
	req.Header.Set("Authorization", "Bearer "+promotedTok)
	resp, err := app.Test(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for promoted user, got status=%d err=%v", resp.StatusCode, err)
	}
	var body struct {
		Role string `json:"role"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatalf("failed to decode body: %v", err)
	}
	if body.Role != string(models.RoleOperations) {
		t.Fatalf("expected live role %q, got %q", models.RoleOperations, body.Role)
	}

	// Lookup failure -> 500 (fails closed)
	SetUserLookup(func(uint) (*AuthUserStatus, error) {
		return nil, errors.New("db unreachable")
	})
	req = httptest.NewRequest(http.MethodGet, "/ops", nil)
	req.Header.Set("Authorization", "Bearer "+promotedTok)
	if resp, err := app.Test(req); err != nil || resp.StatusCode != http.StatusInternalServerError {
		t.Fatalf("expected 500 when lookup fails, got status=%d err=%v", resp.StatusCode, err)
	}
}

func TestOptionalAuth(t *testing.T) {
	app := setupTestApp(t, map[uint]*AuthUserStatus{
		7: {Role: models.RoleSeller, IsActive: true},
		8: {Role: models.RoleBuyer, IsActive: false},
	})

	// Anonymous request passes with 200
	req := httptest.NewRequest(http.MethodGet, "/opt", nil)
	resp, err := app.Test(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for anonymous OptionalAuth, got status=%d err=%v", resp.StatusCode, err)
	}

	// Valid active token uses live DB role
	tok := makeHS256Token(t, testSecret, 7, models.RoleBuyer, time.Now().Add(time.Hour))
	req = httptest.NewRequest(http.MethodGet, "/opt", nil)
	req.Header.Set("Authorization", "Bearer "+tok)
	resp, err = app.Test(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for authenticated OptionalAuth, got status=%d err=%v", resp.StatusCode, err)
	}
	var activeBody struct {
		Anonymous bool   `json:"anonymous"`
		Role      string `json:"role"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&activeBody); err != nil {
		t.Fatalf("failed to decode body: %v", err)
	}
	if activeBody.Anonymous || activeBody.Role != string(models.RoleSeller) {
		t.Fatalf("unexpected OptionalAuth active payload: %+v", activeBody)
	}

	// Deactivated user falls back to anonymous
	inactiveTok := makeHS256Token(t, testSecret, 8, models.RoleBuyer, time.Now().Add(time.Hour))
	req = httptest.NewRequest(http.MethodGet, "/opt", nil)
	req.Header.Set("Authorization", "Bearer "+inactiveTok)
	resp, err = app.Test(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for inactive OptionalAuth, got status=%d err=%v", resp.StatusCode, err)
	}
	var inactiveBody struct {
		Anonymous bool `json:"anonymous"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&inactiveBody); err != nil {
		t.Fatalf("failed to decode body: %v", err)
	}
	if !inactiveBody.Anonymous {
		t.Fatal("expected deactivated user to be treated as anonymous in OptionalAuth")
	}

	// Deleted user falls back to anonymous
	deletedTok := makeHS256Token(t, testSecret, 999, models.RoleAdmin, time.Now().Add(time.Hour))
	req = httptest.NewRequest(http.MethodGet, "/opt", nil)
	req.Header.Set("Authorization", "Bearer "+deletedTok)
	resp, err = app.Test(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for deleted OptionalAuth, got status=%d err=%v", resp.StatusCode, err)
	}
	var deletedBody struct {
		Anonymous bool `json:"anonymous"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&deletedBody); err != nil {
		t.Fatalf("failed to decode body: %v", err)
	}
	if !deletedBody.Anonymous {
		t.Fatal("expected deleted user to be treated as anonymous in OptionalAuth")
	}
}

func TestRequireRole_EnforcesTokenVersionRevocation(t *testing.T) {
	app := setupTestApp(t, map[uint]*AuthUserStatus{
		21: {Role: models.RoleOperations, IsActive: true, TokenVersion: 2},
	})

	// Legacy token with no tv claim (treated as 0) must be rejected when DB token_version is 2.
	staleNoTV := makeHS256Token(t, testSecret, 21, models.RoleOperations, time.Now().Add(time.Hour))
	req := httptest.NewRequest(http.MethodGet, "/ops", nil)
	req.Header.Set("Authorization", "Bearer "+staleNoTV)
	if resp, err := app.Test(req); err != nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for revoked token without tv, got status=%d err=%v", resp.StatusCode, err)
	}

	// Token with matching tv=2 passes.
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"user_id": 21,
		"role":    string(models.RoleOperations),
		"tv":      2,
		"exp":     time.Now().Add(time.Hour).Unix(),
	})
	signed, err := tok.SignedString([]byte(testSecret))
	if err != nil {
		t.Fatalf("failed to sign token: %v", err)
	}
	req = httptest.NewRequest(http.MethodGet, "/ops", nil)
	req.Header.Set("Authorization", "Bearer "+signed)
	if resp, err := app.Test(req); err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for matching tv=2 token, got status=%d err=%v", resp.StatusCode, err)
	}
}
