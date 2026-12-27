package models

import "time"

type Coupon struct {
	BaseModel
	Code           string    `gorm:"not null;uniqueIndex:idx_coupons_code,where:deleted_at IS NULL" json:"code"`
	DiscountType   string    `gorm:"type:varchar(20);default:'percent';not null" json:"discount_type"`
	Discount       float64   `gorm:"not null" json:"discount"`
	ExpiryDate     time.Time `json:"expiry_date"`
	IsActive       bool      `gorm:"default:true;not null" json:"is_active"`
	SellerID       *uint     `gorm:"index" json:"seller_id"`
	MinOrderAmount float64   `gorm:"type:numeric(10,2);default:0;not null" json:"min_order_amount"`
	UsageLimit     *int      `json:"usage_limit"`
	UsedCount      int       `gorm:"default:0;not null" json:"used_count"`
}
