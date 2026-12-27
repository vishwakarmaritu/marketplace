package models

type WishlistItem struct {
	BaseModel
	UserID    uint    `gorm:"uniqueIndex:idx_wishlist_user_product;index;not null" json:"user_id"`
	ProductID uint    `gorm:"uniqueIndex:idx_wishlist_user_product;index;not null" json:"product_id"`
	Product   Product `gorm:"foreignKey:ProductID" json:"product"`
}
