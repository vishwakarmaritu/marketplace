package models

type Notification struct {
	BaseModel
	UserID uint   `gorm:"index;not null" json:"user_id"`
	Type   string `gorm:"type:varchar(40);not null" json:"type"`
	Title  string `gorm:"type:varchar(160);not null" json:"title"`
	Body   string `gorm:"type:text;not null" json:"body"`
	Link   string `gorm:"type:varchar(255)" json:"link"`
	IsRead bool   `gorm:"default:false;not null" json:"is_read"`
}
