package main

import (
	"flag"
	"fmt"
	"log"
	"net/mail"
	"os"
	"strings"

	"github.com/joho/godotenv"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/models"
	"golang.org/x/crypto/bcrypt"
)

func main() {
	if err := godotenv.Load(); err != nil {
		log.Println("Warning: No .env file found, relying on system environment variables")
	}

	roleFlag := flag.String("role", "", "User role to create: admin, operations, seller, or buyer (required)")
	nameFlag := flag.String("name", "", "Full name of the user (required)")
	emailFlag := flag.String("email", "", "Email address of the user (required)")
	passwordFlag := flag.String("password", "", "Password (min 8 chars). Can also be set via SEED_PASSWORD env var")
	flag.Parse()

	role := models.Role(strings.ToLower(strings.TrimSpace(*roleFlag)))
	name := strings.TrimSpace(*nameFlag)
	email := strings.ToLower(strings.TrimSpace(*emailFlag))
	password := *passwordFlag
	if password == "" {
		password = os.Getenv("SEED_PASSWORD")
	}

	switch role {
	case models.RoleAdmin, models.RoleOperations, models.RoleSeller, models.RoleBuyer:
		// valid
	default:
		log.Fatalf("Fatal: invalid -role %q (allowed: admin, operations, seller, buyer)", role)
	}

	if name == "" {
		log.Fatal("Fatal: -name is required")
	}

	addr, err := mail.ParseAddress(email)
	if err != nil || addr.Address != email {
		log.Fatalf("Fatal: invalid -email %q", email)
	}

	if len(password) < 8 {
		log.Fatal("Fatal: password must be at least 8 characters (pass -password or set SEED_PASSWORD)")
	}

	database.Connect()

	var existing models.User
	if err := database.DB.Unscoped().Where("email = ?", email).First(&existing).Error; err == nil {
		log.Fatalf("Fatal: a user with email %q already exists (id=%d, role=%s)", existing.Email, existing.ID, existing.Role)
	}

	hashedPassword, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		log.Fatalf("Fatal: failed to hash password: %v", err)
	}

	user := models.User{
		Name:     name,
		Email:    email,
		Password: string(hashedPassword),
		Role:     role,
	}

	if err := database.DB.Create(&user).Error; err != nil {
		log.Fatalf("Fatal: failed to create user: %v", err)
	}

	fmt.Printf("Created %s account successfully: id=%d email=%s name=%q\n", user.Role, user.ID, user.Email, user.Name)
}
