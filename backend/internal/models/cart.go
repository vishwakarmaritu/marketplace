package models

type Cart struct {
	BaseModel
	UserID uint       `gorm:"uniqueIndex;not null" json:"user_id"`
	Items  []CartItem `json:"items"`
}

type CartItem struct {
	BaseModel
	CartID    uint    `gorm:"uniqueIndex:idx_cart_product;index;not null" json:"cart_id"`
	ProductID uint    `gorm:"uniqueIndex:idx_cart_product;not null" json:"product_id"`
	Product   Product `gorm:"foreignKey:ProductID" json:"product"`
	Quantity  int     `gorm:"not null;default:1" json:"quantity"`
}
