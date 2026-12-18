package handlers

import (
	"encoding/json"
	"net/http"
	"testing"

	"storee/backend/models"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

func billBody(overrides map[string]interface{}) []byte {
	body := map[string]interface{}{
		"billNo":        "STR-181226-101",
		"customerName":  "Asha",
		"customerPhone": "98765 43210",
		"lines": []map[string]interface{}{
			{"key": "p1:aqua", "productName": "Toiletry Kit", "colorName": "Aqua", "unitPrice": 45000, "quantity": 2, "amount": 72000},
		},
		"subtotal":    90000,
		"total":       72000,
		"paymentMode": "UPI",
		"billedAt":    "2026-12-18T10:30:00Z",
	}
	for k, v := range overrides {
		body[k] = v
	}
	out, _ := json.Marshal(body)
	return out
}

func billRouter(h *BillHandler) *gin.Engine {
	r := setupTestRouter()
	r.Use(func(c *gin.Context) { c.Set("userEmail", "admin@example.com") })
	r.PUT("/admin/bills/:id", h.SaveBill)
	r.GET("/admin/bills", h.GetBills)
	return r
}

func TestSaveBill_CreatesBill(t *testing.T) {
	db := setupTestDB(t)
	r := billRouter(NewBillHandler(db))
	id := uuid.New()

	w := performJSONRequest(r, "PUT", "/admin/bills/"+id.String(), billBody(nil), nil)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d, body: %s", w.Code, http.StatusOK, w.Body.String())
	}

	var bill models.ExhibitionBill
	if err := db.First(&bill, "id = ?", id).Error; err != nil {
		t.Fatalf("bill not stored: %v", err)
	}
	if bill.BillNo != "STR-181226-101" || bill.Total != 72000 || bill.Subtotal != 90000 {
		t.Errorf("stored bill = %+v", bill)
	}
	if bill.CreatedBy != "admin@example.com" {
		t.Errorf("createdBy = %q, want admin@example.com", bill.CreatedBy)
	}
	var lines []BillLineRequest
	if err := json.Unmarshal(bill.Lines, &lines); err != nil || len(lines) != 1 || lines[0].Amount != 72000 {
		t.Errorf("stored lines = %s (err %v)", bill.Lines, err)
	}
}

func TestSaveBill_SavingAgainUpdatesInsteadOfDuplicating(t *testing.T) {
	db := setupTestDB(t)
	r := billRouter(NewBillHandler(db))
	id := uuid.New()
	path := "/admin/bills/" + id.String()

	performJSONRequest(r, "PUT", path, billBody(nil), nil)
	w := performJSONRequest(r, "PUT", path, billBody(map[string]interface{}{"total": 70000, "paymentMode": "Cash"}), nil)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d, body: %s", w.Code, http.StatusOK, w.Body.String())
	}

	var bills []models.ExhibitionBill
	db.Find(&bills)
	if len(bills) != 1 {
		t.Fatalf("bill count = %d, want 1", len(bills))
	}
	if bills[0].Total != 70000 || bills[0].PaymentMode != "Cash" {
		t.Errorf("bill not updated: total = %d, paymentMode = %q", bills[0].Total, bills[0].PaymentMode)
	}
}

func TestSaveBill_RejectsBadInput(t *testing.T) {
	db := setupTestDB(t)
	r := billRouter(NewBillHandler(db))
	valid := "/admin/bills/" + uuid.New().String()

	cases := []struct {
		name string
		path string
		body []byte
	}{
		{"id is not a uuid", "/admin/bills/not-a-uuid", billBody(nil)},
		{"no lines", valid, billBody(map[string]interface{}{"lines": []interface{}{}})},
		{"unknown payment mode", valid, billBody(map[string]interface{}{"paymentMode": "Card"})},
		{"negative total", valid, billBody(map[string]interface{}{"total": -1})},
		{"missing bill number", valid, billBody(map[string]interface{}{"billNo": ""})},
		{"zero quantity", valid, billBody(map[string]interface{}{"lines": []map[string]interface{}{
			{"productName": "Toiletry Kit", "unitPrice": 45000, "quantity": 0, "amount": 0},
		}})},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := performJSONRequest(r, "PUT", tc.path, tc.body, nil)
			if w.Code != http.StatusBadRequest {
				t.Errorf("status = %d, want %d, body: %s", w.Code, http.StatusBadRequest, w.Body.String())
			}
		})
	}

	var count int64
	db.Model(&models.ExhibitionBill{}).Count(&count)
	if count != 0 {
		t.Errorf("bill count = %d, want 0", count)
	}
}

func TestGetBills_NewestFirst(t *testing.T) {
	db := setupTestDB(t)
	r := billRouter(NewBillHandler(db))

	performJSONRequest(r, "PUT", "/admin/bills/"+uuid.New().String(),
		billBody(map[string]interface{}{"billNo": "STR-181226-101", "billedAt": "2026-12-18T10:00:00Z"}), nil)
	performJSONRequest(r, "PUT", "/admin/bills/"+uuid.New().String(),
		billBody(map[string]interface{}{"billNo": "STR-181226-102", "billedAt": "2026-12-18T11:00:00Z"}), nil)

	w := performJSONRequest(r, "GET", "/admin/bills", nil, nil)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d, body: %s", w.Code, http.StatusOK, w.Body.String())
	}
	var resp struct {
		Data struct {
			Bills []models.ExhibitionBill `json:"bills"`
		} `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("bad response: %v", err)
	}
	if len(resp.Data.Bills) != 2 || resp.Data.Bills[0].BillNo != "STR-181226-102" {
		t.Errorf("bills = %+v, want STR-181226-102 first of 2", resp.Data.Bills)
	}
}
