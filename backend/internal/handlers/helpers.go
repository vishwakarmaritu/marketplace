package handlers

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"net/mail"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/jackc/pgx/v5/pgconn"
	"golang.org/x/crypto/bcrypt"
)

const (
	maxPasswordBytes = 72
	maxCartQty       = 1000
	maxReviewRunes   = 2000
)

var (
	dummyBcryptOnce sync.Once
	dummyBcryptHash []byte
)

func getDummyBcryptHash() []byte {
	dummyBcryptOnce.Do(func() {
		h, err := bcrypt.GenerateFromPassword([]byte("dummy-constant-time-placeholder"), bcrypt.DefaultCost)
		if err == nil {
			dummyBcryptHash = h
		}
	})
	return dummyBcryptHash
}

func escapeLikePattern(raw string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return r.Replace(raw)
}

func neutralizeCSVCell(raw string) string {
	if raw == "" {
		return raw
	}
	switch raw[0] {
	case '=', '+', '-', '@', '\t', '\r':
		return "'" + raw
	default:
		return raw
	}
}

type httpError struct {
	status  int
	message string
}

func (e *httpError) Error() string {
	return e.message
}

func newHTTPError(status int, message string) error {
	return &httpError{status: status, message: message}
}

func respondHTTPError(c *fiber.Ctx, err error, fallbackMessage string) error {
	var he *httpError
	if errors.As(err, &he) {
		return c.Status(he.status).JSON(fiber.Map{"error": he.message})
	}
	return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": fallbackMessage})
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

func parsePositiveUintParam(c *fiber.Ctx, name string) (uint, error) {
	id, err := c.ParamsInt(name)
	if err != nil || id <= 0 {
		return 0, errors.New("invalid id")
	}
	return uint(id), nil
}

func parsePagination(c *fiber.Ctx, defaultLimit, maxLimit int) (int, int, int) {
	page := 1
	if raw := strings.TrimSpace(c.Query("page")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			page = parsed
		}
	}

	limit := defaultLimit
	if raw := strings.TrimSpace(c.Query("limit")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			if parsed > maxLimit {
				limit = maxLimit
			} else {
				limit = parsed
			}
		}
	}

	offset := (page - 1) * limit
	return page, limit, offset
}

func isValidEmail(email string) bool {
	trimmed := strings.TrimSpace(email)
	if trimmed == "" {
		return false
	}
	addr, err := mail.ParseAddress(trimmed)
	return err == nil && addr.Address == trimmed
}

func isFinite(v float64) bool {
	return !math.IsNaN(v) && !math.IsInf(v, 0)
}

func roundMoney(v float64) float64 {
	return math.Round(v*100) / 100
}

func generateMockRef(prefix string) string {
	b := make([]byte, 4)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("%s-%d", prefix, time.Now().UnixNano())
	}
	return fmt.Sprintf("%s-%s", prefix, strings.ToUpper(hex.EncodeToString(b)))
}
