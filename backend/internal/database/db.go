package database

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"time"

	"github.com/vishwakarmaritu/marketplace/internal/models"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

var DB *gorm.DB

// AutoMigrateSchemas runs GORM AutoMigrate across all marketplace models.
func AutoMigrateSchemas(db *gorm.DB) error {
	return db.AutoMigrate(
		&models.User{},
		&models.Product{},
		&models.Coupon{},
		&models.Cart{},
		&models.CartItem{},
		&models.Order{},
		&models.OrderItem{},
		&models.Payment{},
		&models.OrderStatusEvent{},
		&models.Review{},
		&models.ReviewVote{},
		&models.Dispute{},
		&models.WishlistItem{},
		&models.SellerAlert{},
		&models.RefundRequest{},
		&models.Notification{},
		&models.ShippingAddress{},
	)
}

// ConfigurePool applies bounded PostgreSQL connection pool limits.
func ConfigurePool(db *gorm.DB) error {
	sqlDB, err := db.DB()
	if err != nil {
		return err
	}
	sqlDB.SetMaxOpenConns(25)
	sqlDB.SetMaxIdleConns(10)
	sqlDB.SetConnMaxLifetime(30 * time.Minute)
	sqlDB.SetConnMaxIdleTime(5 * time.Minute)
	return nil
}

// Ping verifies database connectivity within the provided context deadline.
func Ping(ctx context.Context) error {
	if DB == nil {
		return errors.New("database not initialized")
	}
	sqlDB, err := DB.DB()
	if err != nil {
		return err
	}
	return sqlDB.PingContext(ctx)
}

// Close releases underlying PostgreSQL pool connections cleanly on shutdown.
func Close() error {
	if DB == nil {
		return nil
	}
	sqlDB, err := DB.DB()
	if err != nil {
		return err
	}
	return sqlDB.Close()
}

func Connect() {
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		slog.Error("DATABASE_URL environment variable is missing")
		os.Exit(1)
	}

	database, err := gorm.Open(postgres.Open(dsn), &gorm.Config{})
	if err != nil {
		slog.Error("failed to connect to database", "error", err)
		os.Exit(1)
	}

	if err := ConfigurePool(database); err != nil {
		slog.Error("failed to configure database connection pool", "error", err)
		os.Exit(1)
	}
	slog.Info("connected to PostgreSQL database")

	if err := AutoMigrateSchemas(database); err != nil {
		slog.Error("failed to auto-migrate database schemas", "error", err)
		os.Exit(1)
	}

	if err := RunMigrations(database); err != nil {
		slog.Warn("SQL migration warning (check legacy rows if upgrading an existing database)", "error", err)
	}

	slog.Info("database schemas and migrations ready")
	DB = database
}
