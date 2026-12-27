package main

import (
	"flag"
	"fmt"
	"log"
	"os"
	"time"

	"github.com/joho/godotenv"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/models"
	"golang.org/x/crypto/bcrypt"
)

func ensureUser(name, email, password string, role models.Role) models.User {
	var user models.User
	if err := database.DB.Unscoped().Where("email = ?", email).First(&user).Error; err == nil {
		return user
	}

	hashed, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		log.Fatalf("Fatal: failed to hash password for %s: %v", email, err)
	}

	user = models.User{
		Name:     name,
		Email:    email,
		Password: string(hashed),
		Role:     role,
		IsActive: true,
	}
	if err := database.DB.Create(&user).Error; err != nil {
		log.Fatalf("Fatal: failed to create demo user %s: %v", email, err)
	}
	return user
}

func ensureProduct(sellerID uint, title, description, category, sku string, price float64, stock int) {
	var existing models.Product
	if err := database.DB.Where("seller_id = ? AND title = ?", sellerID, title).First(&existing).Error; err == nil {
		if existing.Category == "" || existing.Category == "General" || existing.SKU == "" {
			_ = database.DB.Model(&existing).Updates(map[string]interface{}{
				"category": category,
				"sku":      sku,
			}).Error
		}
		return
	}
	p := models.Product{
		SellerID:    sellerID,
		Title:       title,
		Description: description,
		Category:    category,
		SKU:         sku,
		Price:       price,
		Stock:       stock,
	}
	if err := database.DB.Create(&p).Error; err != nil {
		log.Fatalf("Fatal: failed to create product %q: %v", title, err)
	}
}

func ensureCoupon(code string, discount float64, sellerID *uint, minOrder float64, usageLimit *int) {
	var existing models.Coupon
	if err := database.DB.Where("code = ?", code).First(&existing).Error; err == nil {
		return
	}
	c := models.Coupon{
		Code:           code,
		Discount:       discount,
		ExpiryDate:     time.Now().AddDate(0, 3, 0),
		IsActive:       true,
		SellerID:       sellerID,
		MinOrderAmount: minOrder,
		UsageLimit:     usageLimit,
	}
	if err := database.DB.Create(&c).Error; err != nil {
		log.Fatalf("Fatal: failed to create coupon %q: %v", code, err)
	}
}

func main() {
	if err := godotenv.Load(); err != nil {
		log.Println("Warning: No .env file found, relying on system environment variables")
	}

	passwordFlag := flag.String("password", "", "Password for seeded demo buyer/seller accounts (min 8 chars). Or set SEED_PASSWORD")
	flag.Parse()

	password := *passwordFlag
	if password == "" {
		password = os.Getenv("SEED_PASSWORD")
	}
	if len(password) < 8 {
		log.Fatal("Fatal: password must be at least 8 characters (pass -password or set SEED_PASSWORD)")
	}

	database.Connect()

	sellerA := ensureUser("Studio North", "seller1@bazaar.local", password, models.RoleSeller)
	sellerB := ensureUser("Field Supply", "seller2@bazaar.local", password, models.RoleSeller)
	buyer := ensureUser("Demo Buyer", "buyer@bazaar.local", password, models.RoleBuyer)

	ensureProduct(sellerA.ID, "Aluminum Desk Lamp", "Anodized matte black task lamp with adjustable arm and warm LED.", "Lighting", "SN-LMP-01", 48.00, 14)
	ensureProduct(sellerA.ID, "Grid Mechanical Keyboard", "75% hot-swappable tactile keyboard with PBT keycaps.", "Electronics", "SN-KBD-02", 119.00, 8)
	ensureProduct(sellerA.ID, "Felt Desk Mat", "Wool-blend minimalist desk mat, 90x40cm charcoal.", "Desk Accessories", "SN-MAT-03", 29.00, 3)
	ensureProduct(sellerA.ID, "Brushed Steel Stand", "Vertical laptop dock for compact desk setups.", "Desk Accessories", "SN-STD-04", 55.00, 0)

	ensureProduct(sellerB.ID, "Canvas Utility Tote", "Heavyweight 16oz waxed cotton tote with inner zip pocket.", "Bags & Carry", "FS-TOT-01", 42.00, 18)
	ensureProduct(sellerB.ID, "Insulated Travel Mug", "Double-wall stainless steel 350ml matte mug.", "Drinkware", "FS-MUG-02", 24.00, 22)
	ensureProduct(sellerB.ID, "Hardcover Dot Notebook", "A5 lay-flat stitched notebook with 120gsm paper.", "Stationery", "FS-NTB-03", 16.00, 4)
	ensureProduct(sellerB.ID, "Modular Cable Pouch", "Weather-resistant organizer pouch for chargers and adapters.", "Bags & Carry", "FS-PCH-04", 34.00, 11)

	limitA := 25
	sellerAID := sellerA.ID
	ensureCoupon("NORTH20", 20, &sellerAID, 25, &limitA)
	ensureCoupon("WELCOME10", 10, nil, 0, nil)

	fmt.Println("Demo catalog seeded successfully (idempotent):")
	fmt.Printf("  Seller A: %s (id=%d) — scoped coupon: NORTH20 (20%% off Seller A items, min $25)\n", sellerA.Email, sellerA.ID)
	fmt.Printf("  Seller B: %s (id=%d)\n", sellerB.Email, sellerB.ID)
	fmt.Printf("  Buyer:    %s (id=%d)\n", buyer.Email, buyer.ID)
	fmt.Println("  Platform coupon: WELCOME10 (10% off entire cart)")
	fmt.Println("  Tip: Provision admin/operations accounts separately using go run ./cmd/seed")
}
