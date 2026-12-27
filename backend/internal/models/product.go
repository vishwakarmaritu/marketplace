package models

type Product struct {
	BaseModel
	Title             string  `gorm:"not null" json:"title"`
	Description       string  `json:"description"`
	Category          string  `gorm:"type:varchar(60);index;default:'General';not null" json:"category"`
	SKU               string  `gorm:"type:varchar(60);index" json:"sku"`
	ImageURL          string  `gorm:"type:varchar(500)" json:"image_url"`
	Price             float64 `gorm:"type:numeric(10,2);not null" json:"price"`
	Stock             int     `gorm:"default:0;not null" json:"stock"`
	LowStockThreshold int     `gorm:"default:5;not null" json:"low_stock_threshold"`
	SellerID          uint    `gorm:"index;not null" json:"seller_id"`
}
