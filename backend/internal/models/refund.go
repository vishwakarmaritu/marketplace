package models

import "time"

type RefundRequest struct {
	BaseModel
	OrderID         uint       `gorm:"index;not null" json:"order_id"`
	BuyerID         uint       `gorm:"index;not null" json:"buyer_id"`
	Type            string     `gorm:"type:varchar(20);default:'refund';not null" json:"type"`
	Amount          float64    `gorm:"type:numeric(10,2);not null" json:"amount"`
	Reason          string     `gorm:"type:text;not null" json:"reason"`
	Status          string     `gorm:"type:varchar(20);default:'Requested';not null" json:"status"`
	RestockItems    bool       `gorm:"default:false;not null" json:"restock_items"`
	RefundReference      string     `gorm:"type:varchar(100)" json:"refund_reference,omitempty"`
	ReturnCarrier        string     `gorm:"type:varchar(60)" json:"return_carrier,omitempty"`
	ReturnTrackingNumber string     `gorm:"type:varchar(100)" json:"return_tracking_number,omitempty"`
	AdminNote            string     `gorm:"type:text" json:"admin_note"`
	ProcessedBy     *uint      `json:"processed_by"`
	ProcessedAt     *time.Time `json:"processed_at"`
}
