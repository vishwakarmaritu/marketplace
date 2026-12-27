package models

import (
	"time"

	"gorm.io/gorm"
)

// BaseModel mirrors gorm.Model with snake_case JSON field names and hides DeletedAt.
type BaseModel struct {
	ID        uint           `gorm:"primarykey" json:"id"`
	CreatedAt time.Time      `json:"created_at"`
	UpdatedAt time.Time      `json:"updated_at"`
	DeletedAt gorm.DeletedAt `gorm:"index" json:"-"`
}
