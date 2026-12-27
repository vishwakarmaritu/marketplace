package models

type Dispute struct {
	BaseModel
	OrderID        uint   `gorm:"index;not null" json:"order_id"`
	BuyerID        uint   `gorm:"index;not null" json:"buyer_id"`
	Reason         string `gorm:"type:text;not null" json:"reason"`
	Status         string `gorm:"type:varchar(20);default:'Open';not null" json:"status"`
	SellerResponse string `gorm:"type:text" json:"seller_response"`
	AdminResponse  string `gorm:"type:text" json:"admin_response"`
}
