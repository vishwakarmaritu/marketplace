package database

import (
	"log"
	"os"

	"github.com/vishwakarmaritu/marketplace/internal/models"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

var DB *gorm.DB

func Connect() {

	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		log.Fatal("Fatal: DATABASE_URL environment variable is missing. Check your .env file.")
	}

	database, err := gorm.Open(postgres.Open(dsn), &gorm.Config{})
	if err != nil {
		log.Fatalf("Failed to connect to the database: %v", err)
	}

	log.Println("Successfully connected to the database!")

	err = database.AutoMigrate(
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
	if err != nil {
		log.Fatalf("Failed to auto-migrate database schemas: %v", err)
	}

	// Enforce partial uniqueness where GORM AutoMigrate tags are insufficient or skipped.
	partialIndexes := []string{
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_seller_alerts_active_product ON seller_alerts (product_id) WHERE resolved_at IS NULL AND deleted_at IS NULL`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_disputes_active_order_buyer ON disputes (order_id, buyer_id) WHERE status IN ('Open', 'Under Review') AND deleted_at IS NULL`,
	}
	for _, stmt := range partialIndexes {
		if idxErr := database.Exec(stmt).Error; idxErr != nil {
			log.Printf("Warning: Failed to ensure partial index (%v). Resolve duplicate rows if upgrading an existing database.", idxErr)
		}
	}

	log.Println("Database schemas migrated successfully!")

	DB = database
}
