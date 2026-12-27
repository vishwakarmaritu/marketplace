package models

import "time"

type Review struct {
	BaseModel
	ProductID       uint       `gorm:"uniqueIndex:idx_review_product_buyer;index;not null" json:"product_id"`
	BuyerID         uint       `gorm:"uniqueIndex:idx_review_product_buyer;not null" json:"buyer_id"`
	Rating          int        `gorm:"not null" json:"rating"`
	Comment         string     `gorm:"type:text" json:"comment"`
	HelpfulCount    int        `gorm:"default:0;not null" json:"helpful_count"`
	SellerReply     string     `gorm:"type:text" json:"seller_reply"`
	SellerRepliedAt *time.Time `json:"seller_replied_at,omitempty"`
}

type ReviewVote struct {
	BaseModel
	ReviewID uint `gorm:"uniqueIndex:idx_review_vote_unique;index;not null" json:"review_id"`
	UserID   uint `gorm:"uniqueIndex:idx_review_vote_unique;index;not null" json:"user_id"`
}
