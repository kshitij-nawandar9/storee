package models

import (
	"time"

	"github.com/google/uuid"
	"gorm.io/datatypes"
)

// ExhibitionBill is a bill raised in person (at a stall or exhibition) from the
// admin billing page. It is separate from Order: there is no shipping address,
// payment gateway or fulfilment flow.
type ExhibitionBill struct {
	// ID is generated on the phone, so a bill made offline can be saved later
	// and saving the same bill twice updates it instead of duplicating it.
	ID            uuid.UUID      `json:"id" gorm:"type:char(36);primary_key"`
	BillNo        string         `json:"billNo" gorm:"type:varchar(40);index;not null"`
	CustomerName  string         `json:"customerName" gorm:"type:varchar(255)"`
	CustomerPhone string         `json:"customerPhone" gorm:"type:varchar(20)"`
	Lines         datatypes.JSON `json:"lines" gorm:"column:line_items;type:json;not null"`
	Subtotal      int64          `json:"subtotal" gorm:"not null"`                     // MRP total, in paise
	Total         int64          `json:"total" gorm:"not null"`                        // amount charged, in paise
	PaymentMode   string         `json:"paymentMode" gorm:"type:varchar(20);not null"` // UPI or Cash
	BilledAt      time.Time      `json:"billedAt" gorm:"index;not null"`               // when the bill was raised on the phone
	CreatedBy     string         `json:"createdBy" gorm:"type:varchar(255)"`           // admin email that saved it
	CreatedAt     time.Time      `json:"createdAt"`
	UpdatedAt     time.Time      `json:"updatedAt"`
}
