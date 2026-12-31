package models

import "time"

type Order struct {
	BaseModel
	BuyerID         uint               `gorm:"index;not null" json:"buyer_id"`
	Status          string             `gorm:"type:varchar(20);default:'Placed';not null" json:"status"`
	Subtotal        float64            `gorm:"type:numeric(10,2);default:0;not null" json:"subtotal"`
	DiscountAmount  float64            `gorm:"type:numeric(10,2);default:0;not null" json:"discount_amount"`
	CouponID        *uint              `gorm:"index" json:"coupon_id,omitempty"`
	CouponCode      string             `gorm:"type:varchar(100)" json:"coupon_code"`
	TotalAmount     float64            `gorm:"type:numeric(10,2);not null" json:"total_amount"`
	IdempotencyKey  *string            `gorm:"type:varchar(128);index:idx_orders_buyer_idempotency_lookup" json:"-"`
	ShippingAddress string             `gorm:"type:text" json:"shipping_address"`
	TrackingNumber  string             `gorm:"type:varchar(100)" json:"tracking_number"`
	AssignedOpsID   *uint              `gorm:"index" json:"assigned_ops_id"`
	PackedAt        *time.Time         `json:"packed_at"`
	ShippedAt       *time.Time         `json:"shipped_at"`
	DeliveredAt     *time.Time         `json:"delivered_at"`
	CancelledAt     *time.Time         `json:"cancelled_at"`
	CancelReason    string             `gorm:"type:text" json:"cancel_reason,omitempty"`
	RefundedAt      *time.Time         `json:"refunded_at"`
	ItemsRestocked  bool               `gorm:"default:false;not null" json:"items_restocked"`
	Items           []OrderItem        `json:"items"`
	Payment         *Payment           `gorm:"foreignKey:OrderID" json:"payment,omitempty"`
	StatusEvents    []OrderStatusEvent `gorm:"foreignKey:OrderID" json:"status_events,omitempty"`
}

type OrderItem struct {
	BaseModel
	OrderID   uint    `gorm:"index;not null" json:"order_id"`
	ProductID uint    `gorm:"not null" json:"product_id"`
	Product   Product `gorm:"foreignKey:ProductID" json:"product"`
	Quantity  int     `gorm:"not null" json:"quantity"`
	Price     float64 `gorm:"type:numeric(10,2);not null" json:"price"`
}

type OrderStatusEvent struct {
	BaseModel
	OrderID   uint   `gorm:"index;not null" json:"order_id"`
	Status    string `gorm:"type:varchar(20);not null" json:"status"`
	ChangedBy *uint  `json:"changed_by"`
	Note      string `gorm:"type:text" json:"note"`
}
