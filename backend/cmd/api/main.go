package main

import (
	"log"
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

func main() {
	if err := godotenv.Load(); err != nil {
		log.Println("Warning: No .env file found, relying on system environment variables")
	}

	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("Fatal: Invalid configuration: %v", err)
	}

	if cfg.AppEnv != "production" && len(cfg.JWTSecret) < 32 {
		log.Println("Warning: JWT_SECRET is shorter than 32 characters; use a stronger secret in production")
	}

	middleware.InitAuth(cfg.JWTSecret, cfg.CookieSecure)
	handlers.InitAI(cfg)
	handlers.InitNotifications(cfg.FrontendOrigin)
	database.Connect()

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
		AllowHeaders:     "Origin, Content-Type, Accept, Authorization",
		AllowMethods:     "GET, POST, PUT, PATCH, DELETE, OPTIONS",
		AllowCredentials: true,
	}))

	routes.RegisterRoutes(app)

	log.Printf("Fiber server is starting up on port %s...", cfg.Port)
	if err := app.Listen(":" + cfg.Port); err != nil {
		log.Fatalf("Fatal: Server failed to start: %v", err)
	}
}
