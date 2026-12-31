package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/cors"
	"github.com/gofiber/fiber/v2/middleware/helmet"
	"github.com/gofiber/fiber/v2/middleware/logger"
	"github.com/gofiber/fiber/v2/middleware/recover"
	"github.com/joho/godotenv"
	"github.com/vishwakarmaritu/marketplace/internal/config"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/handlers"
	"github.com/vishwakarmaritu/marketplace/internal/middleware"
	"github.com/vishwakarmaritu/marketplace/internal/routes"
)

func initLogger(appEnv string) {
	var h slog.Handler
	if appEnv == "production" {
		h = slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})
	} else {
		h = slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})
	}
	slog.SetDefault(slog.New(h))
}

func main() {
	if err := godotenv.Load(); err != nil {
		initLogger("development")
		slog.Warn("no .env file loaded; relying on system environment variables")
	}

	cfg, err := config.Load()
	if err != nil {
		initLogger("development")
		slog.Error("invalid configuration", "error", err)
		os.Exit(1)
	}
	initLogger(cfg.AppEnv)

	if cfg.AppEnv != "production" && len(cfg.JWTSecret) < 32 {
		slog.Warn("JWT_SECRET is shorter than 32 characters; use a stronger secret in production")
	}
	if cfg.AppEnv == "production" && config.HasInsecureDBSSL(cfg.DatabaseURL) {
		slog.Warn("DATABASE_URL does not enforce TLS (sslmode=require); acceptable only on an isolated private network, required for managed databases such as AWS RDS")
	}

	middleware.InitAuth(cfg.JWTSecret, cfg.CookieSecure)
	handlers.InitAI(cfg)
	handlers.InitNotifications(cfg.FrontendOrigin)
	database.ConnectWithURL(cfg.DatabaseURL)
	defer func() {
		if err := database.Close(); err != nil {
			slog.Warn("failed to close database pool cleanly", "error", err)
		}
	}()

	fiberCfg := fiber.Config{
		ReadTimeout:  15 * time.Second,
		WriteTimeout: 30 * time.Second,
		IdleTimeout:  60 * time.Second,
	}
	if cfg.TrustedProxyHeader != "" && len(cfg.TrustedProxies) > 0 {
		fiberCfg.ProxyHeader = cfg.TrustedProxyHeader
		fiberCfg.EnableTrustedProxyCheck = true
		fiberCfg.TrustedProxies = cfg.TrustedProxies
	}

	app := fiber.New(fiberCfg)
	app.Use(recover.New())
	app.Use(logger.New())
	app.Use(helmet.New())
	app.Use(cors.New(cors.Config{
		AllowOrigins:     cfg.FrontendOrigin,
		AllowHeaders:     "Origin, Content-Type, Accept, Authorization, Idempotency-Key",
		AllowMethods:     "GET, POST, PUT, PATCH, DELETE, OPTIONS",
		AllowCredentials: true,
	}))

	routes.RegisterRoutes(app)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	listenErr := make(chan error, 1)
	go func() {
		slog.Info("starting HTTP server", "port", cfg.Port, "env", cfg.AppEnv)
		listenErr <- app.Listen(":" + cfg.Port)
	}()

	select {
	case err := <-listenErr:
		if err != nil {
			slog.Error("server exited with error", "error", err)
			os.Exit(1)
		}
	case <-ctx.Done():
		slog.Info("shutdown signal received; draining active connections")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := app.ShutdownWithContext(shutdownCtx); err != nil {
			slog.Error("graceful shutdown failed", "error", err)
			os.Exit(1)
		}
		slog.Info("server shutdown complete")
	}
}
