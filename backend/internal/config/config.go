package config

import (
	"errors"
	"net/url"
	"os"
	"strings"
)

type Config struct {
	DatabaseURL        string
	RequireDBSSL       bool
	JWTSecret          string
	FrontendOrigin     string
	Port               string
	AppEnv             string
	CookieSecure       bool
	TrustedProxyHeader string
	TrustedProxies     []string

	// Optional GenAI configuration (falls back to local DB-grounded mode when unset)
	AIProvider    string
	GeminiAPIKey  string
	GeminiModel   string
	OpenAIAPIKey  string
	OpenAIModel   string
	OpenAIBaseURL string
}

func isWeakOrPlaceholderSecret(secret string) bool {
	lower := strings.ToLower(strings.TrimSpace(secret))
	if len(lower) < 32 {
		return true
	}
	placeholders := []string{
		"replace-with-",
		"changeme",
		"change-me",
		"your-secret",
		"example-secret",
		"dev-secret",
	}
	for _, p := range placeholders {
		if strings.Contains(lower, p) {
			return true
		}
	}
	return false
}

// HasInsecureDBSSL reports whether the PostgreSQL DSN omits sslmode or explicitly
// disables TLS encryption (sslmode=disable).
func HasInsecureDBSSL(dsn string) bool {
	trimmed := strings.TrimSpace(dsn)
	if trimmed == "" {
		return true
	}
	if u, err := url.Parse(trimmed); err == nil && (u.Scheme == "postgres" || u.Scheme == "postgresql") {
		mode := strings.ToLower(strings.TrimSpace(u.Query().Get("sslmode")))
		return mode == "" || mode == "disable"
	}
	// Key-value libpq DSN fallback (e.g. "host=... sslmode=require").
	for _, field := range strings.Fields(trimmed) {
		if strings.HasPrefix(strings.ToLower(field), "sslmode=") {
			val := strings.ToLower(strings.TrimPrefix(field, field[:8]))
			return val == "" || val == "disable"
		}
	}
	return true
}

func Load() (*Config, error) {
	dbURL := strings.TrimSpace(os.Getenv("DATABASE_URL"))
	if dbURL == "" {
		return nil, errors.New("DATABASE_URL environment variable is missing")
	}

	requireDBSSL := strings.EqualFold(strings.TrimSpace(os.Getenv("REQUIRE_DB_SSL")), "true")
	if requireDBSSL && HasInsecureDBSSL(dbURL) {
		return nil, errors.New("DATABASE_URL must enable TLS (e.g. sslmode=require) when REQUIRE_DB_SSL=true")
	}

	jwtSecret := strings.TrimSpace(os.Getenv("JWT_SECRET"))
	if jwtSecret == "" {
		return nil, errors.New("JWT_SECRET environment variable is missing")
	}

	appEnv := strings.ToLower(strings.TrimSpace(os.Getenv("APP_ENV")))
	if appEnv == "" {
		appEnv = "development"
	}
	if appEnv == "production" && isWeakOrPlaceholderSecret(jwtSecret) {
		return nil, errors.New("JWT_SECRET must be a strong non-placeholder secret of at least 32 characters in production")
	}

	frontendOrigin := strings.TrimSpace(os.Getenv("FRONTEND_ORIGIN"))
	if frontendOrigin == "" {
		frontendOrigin = "http://localhost:3000"
	}

	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "8080"
	}

	cookieSecure := strings.EqualFold(strings.TrimSpace(os.Getenv("COOKIE_SECURE")), "true") ||
		appEnv == "production"

	trustedProxyHeader := strings.TrimSpace(os.Getenv("TRUSTED_PROXY_HEADER"))
	trustedProxies := make([]string, 0)
	if rawProxies := strings.TrimSpace(os.Getenv("TRUSTED_PROXIES")); rawProxies != "" {
		for _, p := range strings.Split(rawProxies, ",") {
			trimmed := strings.TrimSpace(p)
			if trimmed != "" {
				trustedProxies = append(trustedProxies, trimmed)
			}
		}
	}

	aiProvider := strings.ToLower(strings.TrimSpace(os.Getenv("AI_PROVIDER")))
	if aiProvider == "" {
		aiProvider = "auto"
	}

	geminiModel := strings.TrimSpace(os.Getenv("GEMINI_MODEL"))
	if geminiModel == "" {
		geminiModel = "gemini-3.5-flash-lite"
	}

	openAIModel := strings.TrimSpace(os.Getenv("OPENAI_MODEL"))
	if openAIModel == "" {
		openAIModel = "gpt-4o-mini"
	}

	openAIBaseURL := strings.TrimRight(strings.TrimSpace(os.Getenv("OPENAI_BASE_URL")), "/")
	if openAIBaseURL == "" {
		openAIBaseURL = "https://api.openai.com/v1"
	}

	return &Config{
		DatabaseURL:        dbURL,
		RequireDBSSL:       requireDBSSL,
		JWTSecret:          jwtSecret,
		FrontendOrigin:     frontendOrigin,
		Port:               port,
		AppEnv:             appEnv,
		CookieSecure:       cookieSecure,
		TrustedProxyHeader: trustedProxyHeader,
		TrustedProxies:     trustedProxies,
		AIProvider:         aiProvider,
		GeminiAPIKey:       strings.TrimSpace(os.Getenv("GEMINI_API_KEY")),
		GeminiModel:        geminiModel,
		OpenAIAPIKey:       strings.TrimSpace(os.Getenv("OPENAI_API_KEY")),
		OpenAIModel:        openAIModel,
		OpenAIBaseURL:      openAIBaseURL,
	}, nil
}
