package middleware

import (
	"errors"
	"os"
	"strings"

	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/models"
	"gorm.io/gorm"
)

const (
	AuthCookieName    = "access_token"
	localUserID       = "userID"
	localUserRole     = "userRole"
	localTokenVersion = "tokenVersion"
)

// AuthUserStatus represents the live account state read from persistent storage.
type AuthUserStatus struct {
	Role         models.Role
	IsActive     bool
	TokenVersion int
}

// UserLookupFunc returns nil, nil when the user does not exist or was soft-deleted.
type UserLookupFunc func(userID uint) (*AuthUserStatus, error)

var (
	configuredJWTSecret    string
	configuredCookieSecure bool
	configuredUserLookup   UserLookupFunc = defaultUserLookup
)

func InitAuth(jwtSecret string, cookieSecure bool) {
	configuredJWTSecret = jwtSecret
	configuredCookieSecure = cookieSecure
}

// SetUserLookup overrides the live user lookup (used by unit tests). Passing nil
// restores the default PostgreSQL-backed lookup.
func SetUserLookup(fn UserLookupFunc) {
	if fn == nil {
		configuredUserLookup = defaultUserLookup
		return
	}
	configuredUserLookup = fn
}

func defaultUserLookup(userID uint) (*AuthUserStatus, error) {
	if database.DB == nil {
		return nil, errors.New("database not initialized")
	}
	var user models.User
	if err := database.DB.Select("id, role, is_active, token_version").First(&user, userID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &AuthUserStatus{
		Role:         user.Role,
		IsActive:     user.IsActive,
		TokenVersion: user.TokenVersion,
	}, nil
}

func JWTSecret() string {
	if configuredJWTSecret != "" {
		return configuredJWTSecret
	}
	return strings.TrimSpace(os.Getenv("JWT_SECRET"))
}

func CookieSecure() bool {
	return configuredCookieSecure
}

func extractToken(c *fiber.Ctx) string {
	authHeader := strings.TrimSpace(c.Get("Authorization"))
	if strings.HasPrefix(authHeader, "Bearer ") {
		token := strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
		if token != "" {
			return token
		}
	}
	return strings.TrimSpace(c.Cookies(AuthCookieName))
}

func extractUserID(raw interface{}) (uint, bool) {
	switch v := raw.(type) {
	case float64:
		if v <= 0 || v != float64(uint(v)) {
			return 0, false
		}
		return uint(v), true
	case int:
		if v <= 0 {
			return 0, false
		}
		return uint(v), true
	case uint:
		if v == 0 {
			return 0, false
		}
		return v, true
	default:
		return 0, false
	}
}

func extractTokenVersion(raw interface{}) (int, bool) {
	if raw == nil {
		return 0, true
	}
	switch v := raw.(type) {
	case float64:
		if v < 0 || v != float64(int(v)) {
			return 0, false
		}
		return int(v), true
	case int:
		if v < 0 {
			return 0, false
		}
		return v, true
	default:
		return 0, false
	}
}

func parseAuthToken(tokenString string, secret string) (uint, models.Role, int, error) {
	token, err := jwt.Parse(tokenString, func(t *jwt.Token) (interface{}, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok || t.Method.Alg() != jwt.SigningMethodHS256.Alg() {
			return nil, errors.New("unexpected signing method")
		}
		return []byte(secret), nil
	}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}))
	if err != nil || !token.Valid {
		return 0, "", 0, errors.New("invalid or expired token")
	}

	claims, ok := token.Claims.(jwt.MapClaims)
	if !ok {
		return 0, "", 0, errors.New("invalid token claims")
	}

	userID, ok := extractUserID(claims["user_id"])
	if !ok {
		return 0, "", 0, errors.New("invalid user identifier in token")
	}

	roleStr, ok := claims["role"].(string)
	if !ok || roleStr == "" {
		return 0, "", 0, errors.New("role missing from token")
	}

	tv, ok := extractTokenVersion(claims["tv"])
	if !ok {
		return 0, "", 0, errors.New("invalid token version")
	}

	return userID, models.Role(roleStr), tv, nil
}

// RequireRole verifies the JWT (from Bearer header or HttpOnly cookie) and
// optionally enforces that the user holds one of allowedRoles. When called
// with no roles, any authenticated user is allowed.
func RequireRole(allowedRoles ...models.Role) fiber.Handler {
	return func(c *fiber.Ctx) error {
		secret := JWTSecret()
		if secret == "" {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error": "Server error: Missing JWT configuration",
			})
		}

		tokenString := extractToken(c)
		if tokenString == "" {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error": "Unauthorized: Missing or invalid token",
			})
		}

		userID, _, tokenVersion, err := parseAuthToken(tokenString, secret)
		if err != nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error": "Unauthorized: " + err.Error(),
			})
		}

		// Verify live account status and role against the database so deactivations,
		// deletions, and role changes take effect immediately.
		status, err := configuredUserLookup(userID)
		if err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error": "Server error: Failed to verify user account",
			})
		}
		if status == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error": "User account no longer exists",
			})
		}
		if tokenVersion != status.TokenVersion {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error": "Session has been revoked. Please sign in again.",
			})
		}
		if !status.IsActive {
			return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
				"error": "Account has been deactivated",
			})
		}
		userRole := status.Role
		if userRole == "" {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error": "Server error: User role missing",
			})
		}

		if len(allowedRoles) > 0 {
			roleAllowed := false
			for _, role := range allowedRoles {
				if userRole == role {
					roleAllowed = true
					break
				}
			}
			if !roleAllowed {
				return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
					"error": "Forbidden: You do not have permission to perform this action",
				})
			}
		}

		c.Locals(localUserID, userID)
		c.Locals(localUserRole, userRole)
		c.Locals(localTokenVersion, tokenVersion)

		return c.Next()
	}
}

// OptionalAuth attaches user identity when a valid JWT is present, and otherwise
// lets the request proceed anonymously.
func OptionalAuth() fiber.Handler {
	return func(c *fiber.Ctx) error {
		secret := JWTSecret()
		tokenString := extractToken(c)
		if secret != "" && tokenString != "" {
			if userID, _, tokenVersion, err := parseAuthToken(tokenString, secret); err == nil {
				if status, lookupErr := configuredUserLookup(userID); lookupErr == nil && status != nil && status.IsActive && status.Role != "" && tokenVersion == status.TokenVersion {
					c.Locals(localUserID, userID)
					c.Locals(localUserRole, status.Role)
					c.Locals(localTokenVersion, tokenVersion)
				}
			}
		}
		return c.Next()
	}
}

func GetAuthUser(c *fiber.Ctx) (uint, models.Role, error) {
	userID, okID := c.Locals(localUserID).(uint)
	userRole, okRole := c.Locals(localUserRole).(models.Role)
	if !okID || userID == 0 || !okRole || userRole == "" {
		return 0, "", errors.New("authenticated user context missing")
	}
	return userID, userRole, nil
}
