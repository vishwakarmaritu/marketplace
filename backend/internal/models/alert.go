package models

import "time"

type SellerAlert struct {
	BaseModel
	SellerID     uint       `gorm:"index;not null" json:"seller_id"`
	ProductID    uint       `gorm:"index;not null" json:"product_id"`
	Product      Product    `gorm:"foreignKey:ProductID" json:"product,omitempty"`
	Type         string     `gorm:"type:varchar(20);not null" json:"type"`
	StockAtAlert int        `gorm:"not null" json:"stock_at_alert"`
	Threshold    int        `gorm:"not null" json:"threshold"`
	Message      string     `gorm:"type:text;not null" json:"message"`
	IsRead       bool       `gorm:"default:false;not null" json:"is_read"`
	ResolvedAt   *time.Time `json:"resolved_at"`
}
