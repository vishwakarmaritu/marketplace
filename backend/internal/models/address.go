package models

type ShippingAddress struct {
	BaseModel
	UserID      uint   `gorm:"index;not null" json:"user_id"`
	Label       string `gorm:"type:varchar(60);not null" json:"label"`
	FullAddress string `gorm:"type:text;not null" json:"full_address"`
	IsDefault   bool   `gorm:"default:false;not null" json:"is_default"`
}
