package models

import "time"

type Payment struct {
	BaseModel
	OrderID         uint       `gorm:"uniqueIndex;not null" json:"order_id"`
	Method          string     `gorm:"type:varchar(30);default:'card';not null" json:"method"`
	Status          string     `gorm:"type:varchar(20);not null" json:"status"`
	Reference       string     `gorm:"type:varchar(100);not null" json:"reference"`
	Amount          float64    `gorm:"type:numeric(10,2);not null" json:"amount"`
	RefundReference string     `gorm:"type:varchar(100)" json:"refund_reference,omitempty"`
	RefundedAt      *time.Time `json:"refunded_at,omitempty"`
}
