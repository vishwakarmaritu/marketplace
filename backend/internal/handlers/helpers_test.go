package handlers

import (
	"encoding/json"
	"math"
	"strings"
	"testing"
	"time"

	"github.com/vishwakarmaritu/marketplace/internal/models"
	"gorm.io/gorm"
)

func TestIsValidEmail(t *testing.T) {
	valid := []string{"user@example.com", "a.b+tag@sub.domain.org"}
	for _, e := range valid {
		if !isValidEmail(e) {
			t.Errorf("expected %q to be valid", e)
		}
	}
	invalid := []string{"", "not-an-email", "Name <user@example.com>"}
	for _, e := range invalid {
		if isValidEmail(e) {
			t.Errorf("expected %q to be invalid", e)
		}
	}
}

func TestMathHelpers(t *testing.T) {
	if !isFinite(12.34) || isFinite(math.NaN()) || isFinite(math.Inf(1)) {
		t.Fatal("isFinite returned unexpected result")
	}
	if got := roundMoney(19.996); got != 20.0 {
		t.Fatalf("expected 20.0, got %v", got)
	}
	if got := roundMoney(10.124); got != 10.12 {
		t.Fatalf("expected 10.12, got %v", got)
	}
}

func TestProcessMockPayment(t *testing.T) {
	cases := []struct {
		method string
		cred   string
		wantOK bool
		prefix string
	}{
		{"card", "1234-mock", true, "CARD-"},
		{"card", "0000-fail", false, "CARD-"},
		{"upi", "mock@upi", true, "UPI-"},
		{"upi", "fail@upi", false, "UPI-"},
		{"wallet", "mock-wallet", true, "WLT-"},
		{"wallet", "bad-wallet", false, "WLT-"},
	}

	for _, tc := range cases {
		ok, ref := processMockPayment(tc.method, tc.cred)
		if ok != tc.wantOK {
			t.Errorf("processMockPayment(%q, %q) ok=%v want %v", tc.method, tc.cred, ok, tc.wantOK)
		}
		if !strings.HasPrefix(ref, tc.prefix) {
			t.Errorf("processMockPayment(%q, %q) ref=%q missing prefix %q", tc.method, tc.cred, ref, tc.prefix)
		}
	}
}

func TestAIHelpersAndLocalReply(t *testing.T) {
	capVal := extractPriceCap("show items under $49.99 please")
	if capVal == nil || *capVal != 49.99 {
		t.Fatalf("expected price cap 49.99, got %v", capVal)
	}

	kws := extractKeywords("how many mechanical keyboard items can i choose from?")
	if len(kws) != 2 || kws[0] != "mechanical" || kws[1] != "keyboard" {
		t.Fatalf("unexpected keywords: %v", kws)
	}

	data := aiContextData{
		RoleLabel:      "buyer",
		CatalogTotal:   7,
		CatalogInStock: 6,
	}
	reply := generateLocalReply(data, "how many items can i choose from?")
	if !strings.Contains(reply, "7 total product listing") || !strings.Contains(reply, "6 currently in stock") {
		t.Fatalf("unexpected count reply: %q", reply)
	}

	prompts := suggestedPromptsForRole("seller")
	if len(prompts) == 0 {
		t.Fatal("expected suggested prompts for seller")
	}
}

func TestAIRateLimiter(t *testing.T) {
	base := time.Date(2026, 12, 27, 10, 0, 0, 0, time.UTC)
	limiter := &aiRateLimiter{buckets: make(map[string][]time.Time)}
	for i := 0; i < aiRateLimitMax; i++ {
		if !limiter.allowAt("user:1", base) {
			t.Fatalf("expected request %d to be allowed", i+1)
		}
	}
	if limiter.allowAt("user:1", base) {
		t.Fatal("expected request over limit to be rejected")
	}
	if !limiter.allowAt("user:2", base) {
		t.Fatal("expected separate user bucket to be allowed")
	}

	// After the window elapses, a new request should prune stale keys from the map.
	later := base.Add(aiRateLimitWindow + time.Second)
	if !limiter.allowAt("user:3", later) {
		t.Fatal("expected user:3 to be allowed after window elapsed")
	}
	if _, exists := limiter.buckets["user:1"]; exists {
		t.Fatal("expected expired user:1 bucket to be evicted")
	}
	if _, exists := limiter.buckets["user:2"]; exists {
		t.Fatal("expected expired user:2 bucket to be evicted")
	}
}

func TestUTCOrderDayExpressions(t *testing.T) {
	if !strings.Contains(utcOrderDayExpr, "AT TIME ZONE 'UTC'") {
		t.Fatalf("expected utcOrderDayExpr to normalize to UTC, got %q", utcOrderDayExpr)
	}
	if !strings.Contains(utcSellerOrderDay, "AT TIME ZONE 'UTC'") {
		t.Fatalf("expected utcSellerOrderDay to normalize to UTC, got %q", utcSellerOrderDay)
	}
}

func TestFillRevenueTrend(t *testing.T) {
	start := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	series := fillRevenueTrend(start, []trendRow{
		{Day: "2026-12-03", Revenue: 125.556, Orders: 2},
	})
	if len(series) != 30 {
		t.Fatalf("expected 30 trend points, got %d", len(series))
	}
	if series[2].Date != "2026-12-03" || series[2].Revenue != 125.56 || series[2].Orders != 2 {
		t.Fatalf("unexpected trend point at index 2: %+v", series[2])
	}
	if series[0].Revenue != 0 || series[0].Orders != 0 {
		t.Fatalf("expected zero-filled point at index 0: %+v", series[0])
	}
}

func TestValidateShippingAddress(t *testing.T) {
	if _, err := validateShippingAddress("   \t\n  "); err == nil {
		t.Fatal("expected empty shipping address to fail")
	}
	got, err := validateShippingAddress("  221B Market Street  ")
	if err != nil || got != "221B Market Street" {
		t.Fatalf("expected trimmed address, got %q err=%v", got, err)
	}
	tooLong := strings.Repeat("a", maxShippingAddressRunes+1)
	if _, err := validateShippingAddress(tooLong); err == nil {
		t.Fatal("expected overly long shipping address to fail")
	}
}

func TestScopeOrderForSellerRedactsPrivateFields(t *testing.T) {
	order := models.Order{
		BaseModel:       models.BaseModel{ID: 42},
		BuyerID:         99,
		Status:          "Placed",
		Subtotal:        150,
		DiscountAmount:  15,
		CouponCode:      "SECRET10",
		TotalAmount:     135,
		ShippingAddress: "123 Private Ln, Apt 4B",
		TrackingNumber:  "TRK-1234",
		Payment: &models.Payment{
			Method:    "card",
			Status:    "Approved",
			Reference: "CARD-DEADBEEF",
			Amount:    135,
		},
		Items: []models.OrderItem{
			{
				BaseModel: models.BaseModel{ID: 1},
				ProductID: 10,
				Product:   models.Product{SellerID: 5, Title: "Seller 5 Item"},
				Quantity:  2,
				Price:     25,
			},
			{
				BaseModel: models.BaseModel{ID: 2},
				ProductID: 20,
				Product:   models.Product{SellerID: 7, Title: "Other Seller Item"},
				Quantity:  1,
				Price:     100,
			},
		},
		StatusEvents: []models.OrderStatusEvent{
			{BaseModel: models.BaseModel{ID: 1}, OrderID: 42, Status: "Placed", Note: "Order placed via card (CARD-DEADBEEF)"},
			{BaseModel: models.BaseModel{ID: 2}, OrderID: 42, Status: "Packed", Note: "Packed at warehouse B"},
		},
	}

	scoped, ok := scopeOrderForSeller(order, 5)
	if !ok {
		t.Fatal("expected order to match seller 5")
	}
	if len(scoped.Items) != 1 || scoped.Items[0].ProductID != 10 {
		t.Fatalf("unexpected seller items: %+v", scoped.Items)
	}
	if scoped.SellerSubtotal != 50 {
		t.Fatalf("expected seller subtotal 50, got %v", scoped.SellerSubtotal)
	}
	if scoped.StatusEvents[0].Note != "Order placed" {
		t.Fatalf("expected payment ref to be redacted, got %q", scoped.StatusEvents[0].Note)
	}
	if scoped.StatusEvents[1].Note != "Packed at warehouse B" {
		t.Fatalf("expected fulfillment note to remain intact, got %q", scoped.StatusEvents[1].Note)
	}

	raw, err := json.Marshal(scoped)
	if err != nil {
		t.Fatalf("marshal failed: %v", err)
	}
	var payload map[string]interface{}
	if err := json.Unmarshal(raw, &payload); err != nil {
		t.Fatalf("unmarshal failed: %v", err)
	}
	for _, forbidden := range []string{"buyer_id", "subtotal", "discount_amount", "coupon_code", "total_amount", "shipping_address", "payment", "assigned_ops_id"} {
		if _, exists := payload[forbidden]; exists {
			t.Fatalf("expected seller order payload to omit %q, got %s", forbidden, string(raw))
		}
	}

	if _, ok := scopeOrderForSeller(order, 999); ok {
		t.Fatal("expected unrelated seller to not match order")
	}
}

func TestIsProductAvailable(t *testing.T) {
	if isProductAvailable(models.Product{}) {
		t.Fatal("expected zero-value product to be unavailable")
	}
	deleted := models.Product{
		BaseModel: models.BaseModel{ID: 7, DeletedAt: gorm.DeletedAt{Time: time.Now(), Valid: true}},
	}
	if isProductAvailable(deleted) {
		t.Fatal("expected soft-deleted product to be unavailable")
	}
	active := models.Product{BaseModel: models.BaseModel{ID: 8}}
	if !isProductAvailable(active) {
		t.Fatal("expected active product to be available")
	}
}

func TestClassifyStockAlert(t *testing.T) {
	if got := classifyStockAlert(0, 5); got != "out_of_stock" {
		t.Fatalf("expected out_of_stock, got %q", got)
	}
	if got := classifyStockAlert(0, 0); got != "out_of_stock" {
		t.Fatalf("expected out_of_stock even when threshold=0, got %q", got)
	}
	if got := classifyStockAlert(3, 5); got != "low_stock" {
		t.Fatalf("expected low_stock, got %q", got)
	}
	if got := classifyStockAlert(5, 5); got != "low_stock" {
		t.Fatalf("expected low_stock at boundary, got %q", got)
	}
	if got := classifyStockAlert(6, 5); got != "" {
		t.Fatalf("expected empty alert for healthy stock, got %q", got)
	}
	if got := classifyStockAlert(2, 0); got != "" {
		t.Fatalf("expected threshold=0 to suppress low_stock alert, got %q", got)
	}
	if msg := buildStockAlertMessage("Desk Lamp", 2, 5, "low_stock"); !strings.Contains(msg, "Desk Lamp") || !strings.Contains(msg, "2") {
		t.Fatalf("unexpected low-stock message: %q", msg)
	}
}

func TestCanCancelOrderStatus(t *testing.T) {
	if !canCancelOrderStatus("Placed", models.RoleBuyer) {
		t.Fatal("expected buyer to cancel Placed order")
	}
	if canCancelOrderStatus("Packed", models.RoleBuyer) || canCancelOrderStatus("Shipped", models.RoleBuyer) || canCancelOrderStatus("Delivered", models.RoleBuyer) {
		t.Fatal("expected buyer to be blocked from cancelling Packed/Shipped/Delivered orders")
	}
	if !canCancelOrderStatus("Placed", models.RoleOperations) || !canCancelOrderStatus("Packed", models.RoleOperations) {
		t.Fatal("expected ops to cancel Placed and Packed orders")
	}
	if canCancelOrderStatus("Shipped", models.RoleAdmin) || canCancelOrderStatus("Delivered", models.RoleAdmin) {
		t.Fatal("expected admin cancellation to stop once shipped")
	}
}

func TestSanitizeNoteForSellerRedactsRefundRefs(t *testing.T) {
	if got := sanitizeNoteForSeller("Cancelled", "Order cancelled — refund issued (RFD-1234ABCD): changed mind"); got != "Order cancelled" {
		t.Fatalf("expected cancellation refund ref to be redacted, got %q", got)
	}
	if got := sanitizeNoteForSeller("Refunded", "Refund processed (RFD-9988AA11): damaged box"); got != "Order refunded" {
		t.Fatalf("expected refund ref to be redacted, got %q", got)
	}
	if got := sanitizeNoteForSeller("Cancelled", "Cancelled by operations: out of area"); !strings.Contains(got, "out of area") {
		t.Fatalf("expected non-sensitive cancel note to stay intact, got %q", got)
	}
}

func TestParseQueryUint(t *testing.T) {
	if v, err := parseQueryUint("42"); err != nil || v != 42 {
		t.Fatalf("expected 42, got %v err=%v", v, err)
	}
	for _, bad := range []string{"0", "-1", "12abc", ""} {
		if _, err := parseQueryUint(bad); err == nil {
			t.Fatalf("expected %q to fail", bad)
		}
	}
}

func TestRankProductRecommendations(t *testing.T) {
	anchor := models.Product{
		BaseModel:   models.BaseModel{ID: 1},
		Title:       "Mechanical Keyboard",
		Description: "Tactile aluminum desk keyboard",
		Price:       100,
		Stock:       10,
		SellerID:    2,
	}
	candidates := []models.Product{
		{BaseModel: models.BaseModel{ID: 2}, Title: "Ceramic Mug", Description: "Handcrafted coffee cup", Price: 20, Stock: 10, SellerID: 9},
		{BaseModel: models.BaseModel{ID: 3}, Title: "Keyboard Wrist Rest", Description: "Walnut desk rest for mechanical keyboard", Price: 45, Stock: 8, SellerID: 5},
		{BaseModel: models.BaseModel{ID: 4}, Title: "Keycap Puller", Description: "Essential keyboard tool", Price: 15, Stock: 12, SellerID: 2},
		{BaseModel: models.BaseModel{ID: 5}, Title: "Aluminum Desk Mat", Description: "Minimal mat", Price: 95, Stock: 0, SellerID: 2},
	}
	coCounts := map[uint]int64{4: 2}
	summaries := map[uint]ratingSummary{
		2: {ProductID: 2, AverageRating: 4.8, ReviewCount: 10},
		3: {ProductID: 3, AverageRating: 4.5, ReviewCount: 4},
		4: {ProductID: 4, AverageRating: 4.2, ReviewCount: 3},
	}
	recs := rankProductRecommendations([]models.Product{anchor}, candidates, coCounts, summaries, map[uint]int64{}, map[uint]bool{1: true}, 3)
	if len(recs) != 3 {
		t.Fatalf("expected 3 recs, got %d", len(recs))
	}
	if recs[0].ID != 4 || recs[0].Reason != "Frequently bought together" {
		t.Fatalf("expected co-purchased item #4 first, got %+v", recs[0])
	}
	if recs[1].ID != 3 {
		t.Fatalf("expected keyword-matching item #3 second, got %+v", recs[1])
	}
}

func TestAnalyticsRangeAndGrowthHelpers(t *testing.T) {
	if k, d, ok := parseAnalyticsRange(""); !ok || k != "30d" || d != 30 {
		t.Fatalf("expected default 30d, got %q %d %v", k, d, ok)
	}
	if k, d, ok := parseAnalyticsRange("7D"); !ok || k != "7d" || d != 7 {
		t.Fatalf("expected 7d, got %q %d %v", k, d, ok)
	}
	if k, d, ok := parseAnalyticsRange("90d"); !ok || k != "90d" || d != 90 {
		t.Fatalf("expected 90d, got %q %d %v", k, d, ok)
	}
	if _, _, ok := parseAnalyticsRange("14d"); ok {
		t.Fatal("expected unsupported range 14d to fail")
	}

	if got := calcGrowthPct(100, 0); got != nil {
		t.Fatalf("expected nil growth when previous is 0, got %v", *got)
	}
	if got := calcGrowthPct(150, 100); got == nil || *got != 50 {
		t.Fatalf("expected 50%% growth, got %v", got)
	}
	if got := calcRatePct(2, 8); got != 25 {
		t.Fatalf("expected 25%% rate, got %v", got)
	}

	start := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	series := fillRevenueTrendDays(start, 7, []trendRow{{Day: "2026-12-02", Revenue: 100, Orders: 4}})
	if len(series) != 7 || series[1].AOV != 25 {
		t.Fatalf("expected 7-day trend with AOV=25 at index 1, got len=%d point=%+v", len(series), series[1])
	}
}

func TestAIContentHelpers(t *testing.T) {
	reviews := []models.Review{
		{Rating: 5, Comment: "Rock solid build quality and arrived quickly."},
		{Rating: 4, Comment: "Great value for daily desk setup."},
		{Rating: 2, Comment: "Packaging could be sturdier."},
	}
	sentiment := computeReviewSentiment(reviews)
	if sentiment.Positive != 2 || sentiment.Negative != 1 || sentiment.Neutral != 0 {
		t.Fatalf("unexpected sentiment counts: %+v", sentiment)
	}
	summary, pros, cons := buildLocalReviewSummary("Desk Lamp", reviews, 3.67, sentiment)
	if !strings.Contains(summary, "Desk Lamp") || len(pros) != 2 || len(cons) != 1 {
		t.Fatalf("unexpected local review summary: %q pros=%v cons=%v", summary, pros, cons)
	}

	rawJSON := "```json\n{\"summary\":\"Buyers love the quality.\",\"pros\":[\"Solid build\"],\"cons\":[\"Thin box\"]}\n```"
	s, p, c, err := parseAIReviewSummaryJSON(rawJSON)
	if err != nil || s != "Buyers love the quality." || len(p) != 1 || len(c) != 1 {
		t.Fatalf("failed to parse fenced JSON: s=%q p=%v c=%v err=%v", s, p, c, err)
	}

	desc := buildLocalProductDescription("Steel Bottle", "Double wall\nLeakproof lid", 29.5, "technical")
	if !strings.Contains(desc, "Double wall") || !strings.Contains(desc, "$29.50") {
		t.Fatalf("unexpected generated technical description: %q", desc)
	}
}

func TestWSOriginAndHub(t *testing.T) {
	InitNotifications("http://localhost:3000, https://shop.example.com/")
	if !isAllowedWSOrigin("http://localhost:3000") || !isAllowedWSOrigin("https://SHOP.EXAMPLE.COM") || !isAllowedWSOrigin("") {
		t.Fatal("expected configured and empty origins to be allowed")
	}
	if isAllowedWSOrigin("https://evil.example.com") {
		t.Fatal("expected untrusted origin to be rejected")
	}

	hub := newNotificationHub()
	client := &wsClient{userID: 7, send: make(chan []byte, 4)}
	hub.register(client)
	if hub.ConnectedUsersCount() != 1 {
		t.Fatalf("expected 1 connected user, got %d", hub.ConnectedUsersCount())
	}
	hub.broadcastJSON(7, map[string]string{"event": "notification"})
	select {
	case msg := <-client.send:
		if !strings.Contains(string(msg), "notification") {
			t.Fatalf("unexpected WS payload: %s", string(msg))
		}
	default:
		t.Fatal("expected broadcasted message in client buffer")
	}
	hub.unregister(client)
	hub.unregister(client) // idempotent double unregister must not panic
	if hub.ConnectedUsersCount() != 0 {
		t.Fatalf("expected 0 connected users after unregister, got %d", hub.ConnectedUsersCount())
	}

	c2 := &wsClient{userID: 9, send: make(chan []byte, 2)}
	hub.register(c2)
	hub.disconnectUser(9)
	if hub.ConnectedUsersCount() != 0 {
		t.Fatalf("expected 0 connected users after disconnectUser, got %d", hub.ConnectedUsersCount())
	}
	hub.unregister(c2) // safe after disconnectUser already removed & closed channel
}

func TestAllocateSellerOrderDiscount(t *testing.T) {
	sellerA := uint(10)
	sellerB := uint(20)

	// Seller A's own coupon discounts Seller A's gross revenue.
	net, disc := allocateSellerOrderDiscount(100, 150, 20, "A20", &sellerA, sellerA)
	if net != 80 || disc != 20 {
		t.Fatalf("expected own coupon net=80 disc=20, got net=%v disc=%v", net, disc)
	}

	// Seller B's coupon does not reduce Seller A's revenue.
	net, disc = allocateSellerOrderDiscount(100, 150, 10, "B10", &sellerB, sellerA)
	if net != 100 || disc != 0 {
		t.Fatalf("expected other seller coupon net=100 disc=0, got net=%v disc=%v", net, disc)
	}

	// Platform coupon is allocated proportionally by gross share.
	net, disc = allocateSellerOrderDiscount(50, 200, 40, "PLAT", nil, sellerA)
	if net != 40 || disc != 10 {
		t.Fatalf("expected platform coupon proportional net=40 disc=10, got net=%v disc=%v", net, disc)
	}
}

func TestFillOrderVolumeTrend(t *testing.T) {
	start := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	series := fillOrderVolumeTrend(start, 3, []orderVolumeRow{
		{Day: "2026-12-01", Status: "Placed", Count: 2},
		{Day: "2026-12-01", Status: "Cancelled", Count: 1},
		{Day: "2026-12-01", Status: "Failed", Count: 4},
		{Day: "2026-12-02", Status: "Refunded", Count: 1},
	})
	if len(series) != 3 {
		t.Fatalf("expected 3 volume points, got %d", len(series))
	}
	if series[0].Placed != 3 || series[0].Cancelled != 1 || series[0].Refunded != 0 {
		t.Fatalf("unexpected day 0 volume: %+v", series[0])
	}
	if series[1].Placed != 1 || series[1].Refunded != 1 {
		t.Fatalf("unexpected day 1 volume: %+v", series[1])
	}
	if series[2].Placed != 0 {
		t.Fatalf("expected zero-filled day 2: %+v", series[2])
	}
}

func TestReviewSummaryCachePruneAndCatalogIntent(t *testing.T) {
	now := time.Date(2026, 12, 27, 12, 0, 0, 0, time.UTC)
	reviewSummaryCacheMu.Lock()
	reviewSummaryCache = map[uint]cachedReviewSummary{
		1: {fingerprint: "old", cachedAt: now.Add(-reviewSummaryCacheTTL - time.Minute)},
		2: {fingerprint: "fresh", cachedAt: now.Add(-time.Minute)},
	}
	pruneReviewSummaryCacheLocked(now)
	_, hasOld := reviewSummaryCache[1]
	_, hasFresh := reviewSummaryCache[2]
	reviewSummaryCache = make(map[uint]cachedReviewSummary)
	reviewSummaryCacheMu.Unlock()
	if hasOld || !hasFresh {
		t.Fatalf("expected expired entry 1 evicted and fresh entry 2 kept (hasOld=%v hasFresh=%v)", hasOld, hasFresh)
	}

	if !wantsCatalogLookup("find items under $50", nil) || !wantsCatalogLookup("browse catalog", nil) {
		t.Fatal("expected catalog intent detection to match")
	}
	if wantsCatalogLookup("summarize my sales performance", nil) {
		t.Fatal("did not expect seller analytics prompt to trigger catalog lookup")
	}
}

func TestCouponDiscountAndImageValidationAndWindow(t *testing.T) {
	if dt, ok := normalizeDiscountType(""); !ok || dt != "percent" {
		t.Fatalf("expected default percent, got %q %v", dt, ok)
	}
	if dt, ok := normalizeDiscountType("FIXED"); !ok || dt != "fixed" {
		t.Fatalf("expected fixed, got %q %v", dt, ok)
	}
	if _, ok := normalizeDiscountType("bogo"); ok {
		t.Fatal("expected unsupported discount type to fail")
	}
	if got := computeCouponDiscount("percent", 20, 150); got != 30 {
		t.Fatalf("expected 30 percent discount, got %v", got)
	}
	if got := computeCouponDiscount("fixed", 25, 100); got != 25 {
		t.Fatalf("expected 25 fixed discount, got %v", got)
	}
	if got := computeCouponDiscount("fixed", 200, 75); got != 75 {
		t.Fatalf("expected fixed discount capped at eligible subtotal 75, got %v", got)
	}

	if u, err := validateImageURL("https://cdn.example.com/item.png"); err != nil || u == "" {
		t.Fatalf("expected https URL valid, got %q err=%v", u, err)
	}
	if u, err := validateImageURL("/images/item.png"); err != nil || u != "/images/item.png" {
		t.Fatalf("expected relative path valid, got %q err=%v", u, err)
	}
	if _, err := validateImageURL("javascript:alert(1)"); err == nil {
		t.Fatal("expected javascript: URL to be rejected")
	}

	k, days, start, endEx, _, ok := resolveAnalyticsWindow("", "2026-12-01", "2026-12-07")
	if !ok || k != "custom" || days != 7 || start.Format("2006-01-02") != "2026-12-01" || endEx.Format("2006-01-02") != "2026-12-08" {
		t.Fatalf("unexpected custom window: k=%q days=%d start=%v endEx=%v ok=%v", k, days, start, endEx, ok)
	}
	if _, _, _, _, _, ok := resolveAnalyticsWindow("", "2026-12-07", "2026-12-01"); ok {
		t.Fatal("expected reversed date range to fail")
	}
}

func TestPhase1SecurityAndFormattingHelpers(t *testing.T) {
	// CSV formula injection neutralization
	for _, dangerous := range []string{"=CMD|' /C calc'!A0", "+SUM(A1)", "-1+2", "@evil", "\ttab", "\rret"} {
		got := neutralizeCSVCell(dangerous)
		if !strings.HasPrefix(got, "'") {
			t.Errorf("expected neutralizeCSVCell(%q) to prefix single quote, got %q", dangerous, got)
		}
	}
	if got := neutralizeCSVCell("Mechanical Keyboard"); got != "Mechanical Keyboard" {
		t.Fatalf("expected safe CSV cell unchanged, got %q", got)
	}

	// ILIKE escaping
	if got := escapeLikePattern(`100%_off\deal`); got != `100\%\_off\\deal` {
		t.Fatalf("unexpected escaped LIKE pattern: %q", got)
	}

	// Rune-safe category truncation (must not split multi-byte UTF-8)
	longCJK := strings.Repeat("茶", 70)
	trimmed := normalizeCategory(longCJK)
	if len([]rune(trimmed)) != 60 {
		t.Fatalf("expected 60 runes after truncation, got %d", len([]rune(trimmed)))
	}

	// Fixed-amount coupon wording in local seller AI reply
	fixedReply := generateLocalReply(aiContextData{
		RoleLabel: "seller",
		SellerCoupons: []models.Coupon{
			{
				Code:           "FLAT20",
				DiscountType:   "fixed",
				Discount:       20,
				MinOrderAmount: 50,
				ExpiryDate:     time.Date(2026, 12, 31, 0, 0, 0, 0, time.UTC),
			},
		},
	}, "show my active coupons")
	if !strings.Contains(fixedReply, "$20.00 off") || strings.Contains(fixedReply, "20.00%") {
		t.Fatalf("expected fixed coupon label '$20.00 off', got %q", fixedReply)
	}
}

func TestPreDeploySecurityAndValidationHelpers(t *testing.T) {
	// Only admin or the product's owning seller may force-refresh AI review summaries.
	if canRefreshReviewSummary(0, models.RoleAdmin, 10) {
		t.Fatal("anonymous user must not force-refresh review summary")
	}
	if canRefreshReviewSummary(5, models.RoleBuyer, 10) {
		t.Fatal("buyer must not force-refresh review summary")
	}
	if canRefreshReviewSummary(5, models.RoleOperations, 10) {
		t.Fatal("operations must not force-refresh review summary")
	}
	if canRefreshReviewSummary(5, models.RoleSeller, 10) {
		t.Fatal("non-owning seller must not force-refresh another seller's review summary")
	}
	if !canRefreshReviewSummary(10, models.RoleSeller, 10) {
		t.Fatal("owning seller should be allowed to force-refresh review summary")
	}
	if !canRefreshReviewSummary(1, models.RoleAdmin, 10) {
		t.Fatal("admin should be allowed to force-refresh review summary")
	}

	// Tracking number and fulfillment note length checks match DB varchar(100) and API cap.
	trk, note, err := validateOrderTrackingAndNote("  TRK-12345  ", "  Packed safely  ")
	if err != nil || trk != "TRK-12345" || note != "Packed safely" {
		t.Fatalf("expected valid tracking/note, got trk=%q note=%q err=%v", trk, note, err)
	}
	if _, _, err := validateOrderTrackingAndNote(strings.Repeat("A", maxTrackingNumberRunes+1), ""); err == nil {
		t.Fatal("expected overly long tracking_number to fail validation")
	}
	if _, _, err := validateOrderTrackingAndNote("TRK-1", strings.Repeat("N", maxFulfillmentNoteRunes+1)); err == nil {
		t.Fatal("expected overly long note to fail validation")
	}
}
