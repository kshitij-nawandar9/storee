package handlers

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"storee/backend/models"
	"storee/backend/utils"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/datatypes"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// maxBillsListed caps GET /admin/bills; the billing page only needs recent bills.
const maxBillsListed = 500

type BillHandler struct {
	DB *gorm.DB
}

func NewBillHandler(db *gorm.DB) *BillHandler {
	return &BillHandler{DB: db}
}

type BillLineRequest struct {
	Key         string `json:"key"`
	ProductName string `json:"productName" binding:"required"`
	ColorName   string `json:"colorName"`
	CustomText  string `json:"customText,omitempty" binding:"max=100"` // name or text to put on the product
	// ToBeDelivered is true when the piece was not handed over at the stall and will be sent later.
	ToBeDelivered bool  `json:"toBeDelivered,omitempty"`
	UnitPrice     int64 `json:"unitPrice" binding:"min=0"` // MRP per piece, in paise
	Quantity      int   `json:"quantity" binding:"required,min=1"`
	Amount        int64 `json:"amount" binding:"min=0"` // charged for the line, in paise
}

type SaveBillRequest struct {
	BillNo        string            `json:"billNo" binding:"required,max=40"`
	CustomerName  string            `json:"customerName" binding:"max=255"`
	CustomerPhone string            `json:"customerPhone" binding:"max=20"`
	Lines         []BillLineRequest `json:"lines" binding:"required,min=1,max=200,dive"`
	Subtotal      int64             `json:"subtotal" binding:"min=0"`
	Total         int64             `json:"total" binding:"min=0"`
	PaymentMode   string            `json:"paymentMode" binding:"required,oneof=UPI Cash"`
	BilledAt      time.Time         `json:"billedAt" binding:"required"`
}

// SaveBill handles PUT /api/v1/admin/bills/:id
// The id comes from the client, so the call is idempotent: saving a bill again
// (a retry after a dropped connection, or an edit) replaces the stored copy.
func (h *BillHandler) SaveBill(c *gin.Context) {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		utils.ErrorResponse(c, http.StatusBadRequest, "Invalid bill ID", err)
		return
	}

	var req SaveBillRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.ErrorResponse(c, http.StatusBadRequest, "Invalid request data", err)
		return
	}

	lines, err := json.Marshal(req.Lines)
	if err != nil {
		utils.ErrorResponse(c, http.StatusInternalServerError, "Failed to save bill", err)
		return
	}

	bill := models.ExhibitionBill{
		ID:            id,
		BillNo:        strings.TrimSpace(req.BillNo),
		CustomerName:  strings.TrimSpace(req.CustomerName),
		CustomerPhone: strings.TrimSpace(req.CustomerPhone),
		Lines:         datatypes.JSON(lines),
		Subtotal:      req.Subtotal,
		Total:         req.Total,
		PaymentMode:   req.PaymentMode,
		BilledAt:      req.BilledAt,
		CreatedBy:     c.GetString("userEmail"),
	}

	// Insert, or on a repeat save overwrite everything except who first saved it and when.
	err = h.DB.Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "id"}},
		DoUpdates: clause.AssignmentColumns([]string{
			"bill_no", "customer_name", "customer_phone", "line_items",
			"subtotal", "total", "payment_mode", "billed_at", "updated_at",
		}),
	}).Create(&bill).Error
	if err != nil {
		utils.ErrorResponse(c, http.StatusInternalServerError, "Failed to save bill", err)
		return
	}

	utils.SuccessResponse(c, http.StatusOK, "Bill saved", bill)
}

// GetBills handles GET /api/v1/admin/bills
// Returns the most recent bills, newest first.
func (h *BillHandler) GetBills(c *gin.Context) {
	var bills []models.ExhibitionBill
	if err := h.DB.Order("billed_at DESC").Limit(maxBillsListed).Find(&bills).Error; err != nil {
		utils.ErrorResponse(c, http.StatusInternalServerError, "Failed to fetch bills", err)
		return
	}
	utils.SuccessResponse(c, http.StatusOK, "Bills retrieved successfully", gin.H{"bills": bills})
}
