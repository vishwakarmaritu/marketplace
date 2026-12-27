package handlers

import (
	"encoding/csv"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/middleware"
	"github.com/vishwakarmaritu/marketplace/internal/models"
)

const (
	lowStockThreshold = 5
	utcOrderDayExpr   = "TO_CHAR(DATE(COALESCE(delivered_at, updated_at) AT TIME ZONE 'UTC'), 'YYYY-MM-DD')"
	utcSellerOrderDay = "TO_CHAR(DATE(COALESCE(orders.delivered_at, orders.updated_at) AT TIME ZONE 'UTC'), 'YYYY-MM-DD')"
	utcCreatedDayExpr = "TO_CHAR(DATE(created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD')"
	utcSellerCreated  = "TO_CHAR(DATE(orders.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD')"
)

type orderVolumePoint struct {
	Date      string `json:"date"`
	Placed    int64  `json:"placed"`
	Cancelled int64  `json:"cancelled"`
	Refunded  int64  `json:"refunded"`
}

type orderVolumeRow struct {
	Day    string
	Status string
	Count  int64
}

type sellerDeliveredOrderRow struct {
	OrderID        uint
	Day            string
	DeliveredAt    time.Time
	OrderCreatedAt time.Time
	OrderSubtotal  float64
	OrderDiscount  float64
	CouponID       *uint
	CouponCode     string
	CouponSellerID *uint
	SellerGross    float64
}

func fillOrderVolumeTrend(startDate time.Time, days int, rows []orderVolumeRow) []orderVolumePoint {
	byDay := make(map[string]*orderVolumePoint, len(rows))
	for _, r := range rows {
		pt, ok := byDay[r.Day]
		if !ok {
			pt = &orderVolumePoint{Date: r.Day}
			byDay[r.Day] = pt
		}
		if r.Status != "Failed" {
			pt.Placed += r.Count
		}
		if r.Status == "Cancelled" {
			pt.Cancelled += r.Count
		}
		if r.Status == "Refunded" {
			pt.Refunded += r.Count
		}
	}

	series := make([]orderVolumePoint, 0, days)
	for i := 0; i < days; i++ {
		dayKey := startDate.AddDate(0, 0, i).Format("2006-01-02")
		if pt, ok := byDay[dayKey]; ok {
			series = append(series, *pt)
		} else {
			series = append(series, orderVolumePoint{Date: dayKey})
		}
	}
	return series
}

func allocateSellerOrderDiscount(gross, orderSubtotal, orderDiscount float64, couponCode string, couponSellerID *uint, targetSellerID uint) (float64, float64) {
	gross = roundMoney(gross)
	if orderDiscount <= 0 || strings.TrimSpace(couponCode) == "" {
		return gross, 0
	}
	discountShare := 0.0
	if couponSellerID != nil {
		if *couponSellerID == targetSellerID {
			discountShare = math.Min(gross, orderDiscount)
		}
	} else if orderSubtotal > 0 {
		discountShare = math.Min(gross, orderDiscount*(gross/orderSubtotal))
	}
	discountShare = roundMoney(discountShare)
	net := math.Max(0, roundMoney(gross-discountShare))
	return net, discountShare
}

func resolveLegacyCouponSellers(rows []sellerDeliveredOrderRow) {
	codes := make([]string, 0)
	seen := make(map[string]bool)
	for _, r := range rows {
		if r.CouponID == nil && strings.TrimSpace(r.CouponCode) != "" && !seen[r.CouponCode] {
			seen[r.CouponCode] = true
			codes = append(codes, r.CouponCode)
		}
	}
	if len(codes) == 0 {
		return
	}
	var coupons []models.Coupon
	if err := database.DB.Unscoped().Where("code IN ?", codes).Order("created_at DESC, id DESC").Find(&coupons).Error; err != nil {
		return
	}
	byCode := make(map[string][]models.Coupon, len(codes))
	for _, cp := range coupons {
		byCode[cp.Code] = append(byCode[cp.Code], cp)
	}
	for i := range rows {
		if rows[i].CouponID != nil || strings.TrimSpace(rows[i].CouponCode) == "" {
			continue
		}
		for _, cp := range byCode[rows[i].CouponCode] {
			if !cp.CreatedAt.After(rows[i].OrderCreatedAt) {
				rows[i].CouponSellerID = cp.SellerID
				break
			}
		}
	}
}

type deliveredSalesTotals struct {
	NetRevenue     float64
	GrossRevenue   float64
	TotalDiscounts float64
}

type periodTotals struct {
	Revenue float64
	Orders  int64
}

type revenueTrendPoint struct {
	Date    string  `json:"date"`
	Revenue float64 `json:"revenue"`
	Orders  int64   `json:"orders"`
	AOV     float64 `json:"aov"`
}

type trendRow struct {
	Day     string
	Revenue float64
	Orders  int64
}

type topProductRow struct {
	ProductID uint    `json:"product_id"`
	Title     string  `json:"title"`
	UnitsSold int64   `json:"units_sold"`
	Revenue   float64 `json:"revenue"`
}

type couponImpactRow struct {
	Code          string  `json:"code"`
	Uses          int64   `json:"uses"`
	TotalDiscount float64 `json:"total_discount"`
}

type sellerLeaderboardRow struct {
	SellerID   uint    `json:"seller_id"`
	SellerName string  `json:"seller_name"`
	Orders     int64   `json:"orders"`
	UnitsSold  int64   `json:"units_sold"`
	Revenue    float64 `json:"revenue"`
}

type statusCountRow struct {
	Status string
	Count  int64
}

type roleCountRow struct {
	Role  string
	Count int64
}

type categorySalesRow struct {
	Category  string  `json:"category"`
	UnitsSold int64   `json:"units_sold"`
	Revenue   float64 `json:"revenue"`
}

func resolveAnalyticsWindow(rawRange, rawStart, rawEnd string) (string, int, time.Time, time.Time, time.Time, bool) {
	startStr := strings.TrimSpace(rawStart)
	endStr := strings.TrimSpace(rawEnd)
	if startStr != "" || endStr != "" {
		s, errS := time.Parse("2006-01-02", startStr)
		e, errE := time.Parse("2006-01-02", endStr)
		if errS != nil || errE != nil || e.Before(s) {
			return "", 0, time.Time{}, time.Time{}, time.Time{}, false
		}
		days := int(e.Sub(s).Hours()/24) + 1
		if days < 1 || days > 366 {
			return "", 0, time.Time{}, time.Time{}, time.Time{}, false
		}
		startDate := s.UTC()
		endExclusive := e.UTC().AddDate(0, 0, 1)
		prevStart := startDate.AddDate(0, 0, -days)
		return "custom", days, startDate, endExclusive, prevStart, true
	}

	rangeKey, rangeDays, ok := parseAnalyticsRange(rawRange)
	if !ok {
		return "", 0, time.Time{}, time.Time{}, time.Time{}, false
	}
	startDate := time.Now().UTC().Truncate(24*time.Hour).AddDate(0, 0, -(rangeDays - 1))
	endExclusive := startDate.AddDate(0, 0, rangeDays)
	prevStart := startDate.AddDate(0, 0, -rangeDays)
	return rangeKey, rangeDays, startDate, endExclusive, prevStart, true
}
func parseAnalyticsRange(raw string) (string, int, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "30d":
		return "30d", 30, true
	case "7d":
		return "7d", 7, true
	case "90d":
		return "90d", 90, true
	default:
		return "", 0, false
	}
}

func calcGrowthPct(current, previous float64) *float64 {
	if previous <= 0 {
		return nil
	}
	pct := roundMoney(((current - previous) / previous) * 100)
	return &pct
}

func calcRatePct(part, total int64) float64 {
	if total <= 0 {
		return 0
	}
	return roundMoney((float64(part) / float64(total)) * 100)
}

func fillRevenueTrendDays(startDate time.Time, days int, rows []trendRow) []revenueTrendPoint {
	byDay := make(map[string]trendRow, len(rows))
	for _, r := range rows {
		byDay[r.Day] = r
	}

	series := make([]revenueTrendPoint, 0, days)
	for i := 0; i < days; i++ {
		dayKey := startDate.AddDate(0, 0, i).Format("2006-01-02")
		row := byDay[dayKey]
		rev := roundMoney(row.Revenue)
		aov := 0.0
		if row.Orders > 0 {
			aov = roundMoney(rev / float64(row.Orders))
		}
		series = append(series, revenueTrendPoint{
			Date:    dayKey,
			Revenue: rev,
			Orders:  row.Orders,
			AOV:     aov,
		})
	}
	return series
}

func fillRevenueTrend(startDate time.Time, rows []trendRow) []revenueTrendPoint {
	return fillRevenueTrendDays(startDate, 30, rows)
}

func summarizePeriodFromTrend(series []revenueTrendPoint) (float64, int64, float64) {
	var rev float64
	var orders int64
	for _, p := range series {
		rev += p.Revenue
		orders += p.Orders
	}
	rev = roundMoney(rev)
	aov := 0.0
	if orders > 0 {
		aov = roundMoney(rev / float64(orders))
	}
	return rev, orders, aov
}

func GetMarketplaceAnalytics(c *fiber.Ctx) error {
	rangeKey, rangeDays, startDate, endExclusive, prevStart, ok := resolveAnalyticsWindow(c.Query("range"), c.Query("start_date"), c.Query("end_date"))
	if !ok {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid date range. Use range=7d|30d|90d or start_date & end_date (YYYY-MM-DD, max 366 days)"})
	}

	var salesTotals deliveredSalesTotals
	var successfulOrders int64
	var failedOrders int64
	var totalStock int64
	outOfStockProducts := make([]models.Product, 0)
	lowStockProducts := make([]models.Product, 0)

	if err := database.DB.Model(&models.Order{}).
		Select("COALESCE(SUM(total_amount), 0) AS net_revenue, COALESCE(SUM(CASE WHEN subtotal > 0 THEN subtotal ELSE total_amount END), 0) AS gross_revenue, COALESCE(SUM(discount_amount), 0) AS total_discounts").
		Where("status = ?", "Delivered").
		Scan(&salesTotals).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to compute sales analytics"})
	}

	// Subtract processed partial refunds on orders still in Delivered status so net revenue
	// stays accurate without double-subtracting fully Refunded orders.
	var totalPartialRefunds float64
	if err := database.DB.Table("refund_requests").
		Joins("JOIN orders ON orders.id = refund_requests.order_id AND orders.deleted_at IS NULL").
		Select("COALESCE(SUM(refund_requests.amount), 0)").
		Where("refund_requests.deleted_at IS NULL AND refund_requests.status = ? AND refund_requests.type = ? AND orders.status = ?", "Processed", "refund", "Delivered").
		Scan(&totalPartialRefunds).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to adjust revenue for partial refunds"})
	}
	salesTotals.NetRevenue = math.Max(0, roundMoney(salesTotals.NetRevenue-totalPartialRefunds))

	if err := database.DB.Model(&models.Order{}).
		Where("status NOT IN ?", []string{"Failed", "Cancelled", "Refunded"}).
		Count(&successfulOrders).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count successful orders"})
	}

	if err := database.DB.Model(&models.Order{}).
		Where("status = ?", "Failed").
		Count(&failedOrders).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count failed orders"})
	}

	statusRows := make([]statusCountRow, 0)
	if err := database.DB.Model(&models.Order{}).
		Select("status, COUNT(*) AS count").
		Group("status").
		Scan(&statusRows).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to group orders by status"})
	}
	byStatus := map[string]int64{
		"Placed":    0,
		"Packed":    0,
		"Shipped":   0,
		"Delivered": 0,
		"Cancelled": 0,
		"Refunded":  0,
		"Failed":    0,
	}
	var totalNonFailedOrders int64
	for _, r := range statusRows {
		byStatus[r.Status] = r.Count
		if r.Status != "Failed" {
			totalNonFailedOrders += r.Count
		}
	}

	trendRows := make([]trendRow, 0)
	if err := database.DB.Model(&models.Order{}).
		Select(utcOrderDayExpr+" AS day, COALESCE(SUM(total_amount), 0) AS revenue, COUNT(*) AS orders").
		Where("status = ? AND COALESCE(delivered_at, updated_at) >= ? AND COALESCE(delivered_at, updated_at) < ?", "Delivered", startDate, endExclusive).
		Group("day").
		Order("day ASC").
		Scan(&trendRows).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to compute revenue trend"})
	}
	type partialRefundDayRow struct {
		Day    string
		Amount float64
	}
	partialByDayRows := make([]partialRefundDayRow, 0)
	if err := database.DB.Table("refund_requests").
		Joins("JOIN orders ON orders.id = refund_requests.order_id AND orders.deleted_at IS NULL").
		Select(utcSellerOrderDay+" AS day, COALESCE(SUM(refund_requests.amount), 0) AS amount").
		Where("refund_requests.deleted_at IS NULL AND refund_requests.status = ? AND refund_requests.type = ? AND orders.status = ? AND COALESCE(orders.delivered_at, orders.updated_at) >= ? AND COALESCE(orders.delivered_at, orders.updated_at) < ?", "Processed", "refund", "Delivered", startDate, endExclusive).
		Group("day").
		Scan(&partialByDayRows).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to adjust revenue trend for partial refunds"})
	}
	partialByDay := make(map[string]float64, len(partialByDayRows))
	for _, pr := range partialByDayRows {
		partialByDay[pr.Day] = pr.Amount
	}
	for i := range trendRows {
		if adj := partialByDay[trendRows[i].Day]; adj > 0 {
			trendRows[i].Revenue = math.Max(0, roundMoney(trendRows[i].Revenue-adj))
		}
	}
	revenueTrend := fillRevenueTrendDays(startDate, rangeDays, trendRows)
	periodRev, periodOrders, periodAOV := summarizePeriodFromTrend(revenueTrend)

	volumeRows := make([]orderVolumeRow, 0)
	if err := database.DB.Model(&models.Order{}).
		Select(utcCreatedDayExpr+" AS day, status, COUNT(*) AS count").
		Where("created_at >= ? AND created_at < ?", startDate, endExclusive).
		Group("day, status").
		Scan(&volumeRows).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to compute order volume trend"})
	}
	ordersTrend := fillOrderVolumeTrend(startDate, rangeDays, volumeRows)

	categoryBreakdown := make([]categorySalesRow, 0)
	if err := database.DB.Table("order_items").
		Select("COALESCE(NULLIF(products.category, ''), 'General') AS category, COALESCE(SUM(order_items.quantity), 0) AS units_sold, COALESCE(SUM(order_items.quantity * order_items.price), 0) AS revenue").
		Joins("JOIN orders ON orders.id = order_items.order_id").
		Joins("LEFT JOIN products ON products.id = order_items.product_id").
		Where("orders.status = ? AND orders.deleted_at IS NULL AND order_items.deleted_at IS NULL", "Delivered").
		Group("category").
		Order("revenue DESC, units_sold DESC").
		Scan(&categoryBreakdown).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to compute category breakdown"})
	}
	for i := range categoryBreakdown {
		categoryBreakdown[i].Revenue = roundMoney(categoryBreakdown[i].Revenue)
	}

	var prevTotals periodTotals
	if err := database.DB.Model(&models.Order{}).
		Select("COALESCE(SUM(total_amount), 0) AS revenue, COUNT(*) AS orders").
		Where("status = ? AND COALESCE(delivered_at, updated_at) >= ? AND COALESCE(delivered_at, updated_at) < ?", "Delivered", prevStart, startDate).
		Scan(&prevTotals).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to compute previous period totals"})
	}
	var prevPartialRefunds float64
	if err := database.DB.Table("refund_requests").
		Joins("JOIN orders ON orders.id = refund_requests.order_id AND orders.deleted_at IS NULL").
		Select("COALESCE(SUM(refund_requests.amount), 0)").
		Where("refund_requests.deleted_at IS NULL AND refund_requests.status = ? AND refund_requests.type = ? AND orders.status = ? AND COALESCE(orders.delivered_at, orders.updated_at) >= ? AND COALESCE(orders.delivered_at, orders.updated_at) < ?", "Processed", "refund", "Delivered", prevStart, startDate).
		Scan(&prevPartialRefunds).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to adjust previous period for partial refunds"})
	}
	prevTotals.Revenue = math.Max(0, roundMoney(prevTotals.Revenue-prevPartialRefunds))
	prevAOV := 0.0
	if prevTotals.Orders > 0 {
		prevAOV = roundMoney(prevTotals.Revenue / float64(prevTotals.Orders))
	}

	// Refunds & cancellations summary
	var openRefundRequests int64
	var refundedAmount float64
	if err := database.DB.Model(&models.RefundRequest{}).
		Where("status IN ?", []string{"Requested", "Approved"}).
		Count(&openRefundRequests).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count open refund requests"})
	}
	if err := database.DB.Model(&models.RefundRequest{}).
		Select("COALESCE(SUM(amount), 0)").
		Where("status = ?", "Processed").
		Scan(&refundedAmount).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to compute refunded amount"})
	}

	// Coupon impact (non-failed orders with coupon applied)
	type couponAggregate struct {
		OrdersWithCoupons int64
		TotalDiscounts    float64
	}
	var couponAgg couponAggregate
	if err := database.DB.Model(&models.Order{}).
		Select("COUNT(*) AS orders_with_coupons, COALESCE(SUM(discount_amount), 0) AS total_discounts").
		Where("coupon_code <> '' AND status NOT IN ?", []string{"Failed", "Cancelled"}).
		Scan(&couponAgg).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to compute coupon impact"})
	}
	avgDiscount := 0.0
	if couponAgg.OrdersWithCoupons > 0 {
		avgDiscount = roundMoney(couponAgg.TotalDiscounts / float64(couponAgg.OrdersWithCoupons))
	}
	topCoupons := make([]couponImpactRow, 0)
	if err := database.DB.Model(&models.Order{}).
		Select("coupon_code AS code, COUNT(*) AS uses, COALESCE(SUM(discount_amount), 0) AS total_discount").
		Where("coupon_code <> '' AND status NOT IN ?", []string{"Failed", "Cancelled"}).
		Group("coupon_code").
		Order("uses DESC, total_discount DESC").
		Limit(5).
		Scan(&topCoupons).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch top coupons"})
	}
	for i := range topCoupons {
		topCoupons[i].TotalDiscount = roundMoney(topCoupons[i].TotalDiscount)
	}

	// Seller leaderboard (delivered orders)
	sellerBoard := make([]sellerLeaderboardRow, 0)
	if err := database.DB.Table("order_items").
		Select("products.seller_id, COALESCE(users.name, 'Seller') AS seller_name, COUNT(DISTINCT orders.id) AS orders, COALESCE(SUM(order_items.quantity), 0) AS units_sold, COALESCE(SUM(order_items.quantity * order_items.price), 0) AS revenue").
		Joins("JOIN orders ON orders.id = order_items.order_id").
		Joins("JOIN products ON products.id = order_items.product_id").
		Joins("LEFT JOIN users ON users.id = products.seller_id").
		Where("orders.status = ? AND orders.deleted_at IS NULL AND order_items.deleted_at IS NULL", "Delivered").
		Group("products.seller_id, users.name").
		Order("revenue DESC, units_sold DESC").
		Limit(5).
		Scan(&sellerBoard).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch seller leaderboard"})
	}
	for i := range sellerBoard {
		sellerBoard[i].Revenue = roundMoney(sellerBoard[i].Revenue)
	}

	if err := database.DB.Model(&models.Product{}).
		Select("COALESCE(SUM(stock), 0)").
		Scan(&totalStock).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to compute inventory analytics"})
	}

	if err := database.DB.Where("stock = ?", 0).Find(&outOfStockProducts).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch out-of-stock products"})
	}

	if err := database.DB.Where("stock > 0 AND low_stock_threshold > 0 AND stock <= low_stock_threshold").Find(&lowStockProducts).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch low-stock products"})
	}

	topProducts := make([]topProductRow, 0)
	if err := database.DB.Table("order_items").
		Select("order_items.product_id, COALESCE(products.title, 'Deleted Product') AS title, SUM(order_items.quantity) AS units_sold, COALESCE(SUM(order_items.quantity * order_items.price), 0) AS revenue").
		Joins("JOIN orders ON orders.id = order_items.order_id").
		Joins("LEFT JOIN products ON products.id = order_items.product_id").
		Where("orders.status = ? AND orders.deleted_at IS NULL AND order_items.deleted_at IS NULL", "Delivered").
		Group("order_items.product_id, products.title").
		Order("units_sold DESC, revenue DESC").
		Limit(5).
		Scan(&topProducts).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch top products"})
	}
	for i := range topProducts {
		topProducts[i].Revenue = roundMoney(topProducts[i].Revenue)
	}

	var totalUsers int64
	if err := database.DB.Model(&models.User{}).Count(&totalUsers).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count users"})
	}

	var inactiveUsers int64
	if err := database.DB.Model(&models.User{}).Where("is_active = ?", false).Count(&inactiveUsers).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count inactive users"})
	}

	roleRows := make([]roleCountRow, 0)
	if err := database.DB.Model(&models.User{}).
		Select("role, COUNT(*) AS count").
		Group("role").
		Scan(&roleRows).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to group users by role"})
	}
	byRole := map[string]int64{
		"buyer":      0,
		"seller":     0,
		"operations": 0,
		"admin":      0,
	}
	for _, r := range roleRows {
		byRole[r.Role] = r.Count
	}

	disputeRows := make([]statusCountRow, 0)
	if err := database.DB.Model(&models.Dispute{}).
		Select("status, COUNT(*) AS count").
		Group("status").
		Scan(&disputeRows).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to group disputes by status"})
	}
	disputesByStatus := map[string]int64{
		"Open":         0,
		"Under Review": 0,
		"Resolved":     0,
		"Rejected":     0,
	}
	for _, r := range disputeRows {
		disputesByStatus[r.Status] = r.Count
	}

	return c.JSON(fiber.Map{
		"range":      rangeKey,
		"range_days": rangeDays,
		"sales": fiber.Map{
			"total_delivered_revenue":   roundMoney(salesTotals.NetRevenue),
			"gross_delivered_revenue":   roundMoney(salesTotals.GrossRevenue),
			"total_delivered_discounts": roundMoney(salesTotals.TotalDiscounts),
			"period_revenue":            periodRev,
			"previous_period_revenue":   prevTotals.Revenue,
			"revenue_growth_pct":        calcGrowthPct(periodRev, prevTotals.Revenue),
			"period_orders":             periodOrders,
			"previous_period_orders":    prevTotals.Orders,
			"orders_growth_pct":         calcGrowthPct(float64(periodOrders), float64(prevTotals.Orders)),
			"average_order_value":       periodAOV,
			"previous_aov":              prevAOV,
			"aov_growth_pct":            calcGrowthPct(periodAOV, prevAOV),
			"revenue_trend":             revenueTrend,
			"orders_trend":              ordersTrend,
		},
		"orders": fiber.Map{
			"successful_count": successfulOrders,
			"failed_count":     failedOrders,
			"by_status":        byStatus,
		},
		"refunds_and_cancellations": fiber.Map{
			"cancelled_count":       byStatus["Cancelled"],
			"refunded_count":        byStatus["Refunded"],
			"open_refund_requests":  openRefundRequests,
			"refunded_amount":       roundMoney(refundedAmount),
			"cancellation_rate_pct": calcRatePct(byStatus["Cancelled"], totalNonFailedOrders),
			"refund_rate_pct":       calcRatePct(byStatus["Refunded"], totalNonFailedOrders),
		},
		"coupon_impact": fiber.Map{
			"orders_with_coupons":    couponAgg.OrdersWithCoupons,
			"total_discounts":        roundMoney(couponAgg.TotalDiscounts),
			"avg_discount_per_order": avgDiscount,
			"top_coupons":            topCoupons,
		},
		"seller_leaderboard": sellerBoard,
		"category_breakdown": categoryBreakdown,
		"inventory": fiber.Map{
			"total_units_in_stock": totalStock,
			"out_of_stock_count":   len(outOfStockProducts),
			"out_of_stock_items":   outOfStockProducts,
			"low_stock_threshold":        lowStockThreshold,
			"uses_per_product_threshold": true,
			"low_stock_count":            len(lowStockProducts),
			"low_stock_items":            lowStockProducts,
		},
		"top_products": topProducts,
		"users": fiber.Map{
			"total":          totalUsers,
			"inactive_count": inactiveUsers,
			"by_role":        byRole,
		},
		"disputes": fiber.Map{
			"open_count":         disputesByStatus["Open"],
			"under_review_count": disputesByStatus["Under Review"],
			"resolved_count":     disputesByStatus["Resolved"],
			"rejected_count":     disputesByStatus["Rejected"],
		},
	})
}

func GetSellerAnalytics(c *fiber.Ctx) error {
	rangeKey, rangeDays, startDate, endExclusive, prevStart, ok := resolveAnalyticsWindow(c.Query("range"), c.Query("start_date"), c.Query("end_date"))
	if !ok {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid date range. Use range=7d|30d|90d or start_date & end_date (YYYY-MM-DD, max 366 days)"})
	}

	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	targetSellerID := userID
	if userRole == models.RoleAdmin {
		rawSellerID := strings.TrimSpace(c.Query("seller_id"))
		if rawSellerID == "" {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "seller_id query parameter is required for admin requests"})
		}
		parsed, parseErr := strconv.ParseUint(rawSellerID, 10, 64)
		if parseErr != nil || parsed == 0 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid seller_id query parameter"})
		}
		targetSellerID = uint(parsed)
	}

	var deliveredRows []sellerDeliveredOrderRow
	if err := database.DB.Table("order_items").
		Select("orders.id AS order_id, "+utcSellerOrderDay+" AS day, COALESCE(orders.delivered_at, orders.updated_at) AS delivered_at, orders.created_at AS order_created_at, orders.subtotal AS order_subtotal, orders.discount_amount AS order_discount, orders.coupon_id AS coupon_id, orders.coupon_code AS coupon_code, coupons.seller_id AS coupon_seller_id, COALESCE(SUM(order_items.quantity * order_items.price), 0) AS seller_gross").
		Joins("JOIN orders ON orders.id = order_items.order_id").
		Joins("JOIN products ON products.id = order_items.product_id").
		Joins("LEFT JOIN coupons ON coupons.id = orders.coupon_id").
		Where("products.seller_id = ? AND orders.status = ? AND orders.deleted_at IS NULL AND order_items.deleted_at IS NULL", targetSellerID, "Delivered").
		Group("orders.id, "+utcSellerOrderDay+", COALESCE(orders.delivered_at, orders.updated_at), orders.created_at, orders.subtotal, orders.discount_amount, orders.coupon_id, orders.coupon_code, coupons.seller_id").
		Scan(&deliveredRows).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to compute seller revenue"})
	}
	resolveLegacyCouponSellers(deliveredRows)

	// Load processed partial refunds on this seller's Delivered orders so net revenue
	// reflects partial refunds proportionally without double-subtracting fully Refunded orders.
	partialByOrder := make(map[uint]float64)
	if len(deliveredRows) > 0 {
		orderIDs := make([]uint, 0, len(deliveredRows))
		for _, r := range deliveredRows {
			orderIDs = append(orderIDs, r.OrderID)
		}
		type partialByOrderRow struct {
			OrderID uint
			Amount  float64
		}
		var prRows []partialByOrderRow
		if err := database.DB.Model(&models.RefundRequest{}).
			Select("order_id, COALESCE(SUM(amount), 0) AS amount").
			Where("order_id IN ? AND status = ? AND type = ?", orderIDs, "Processed", "refund").
			Group("order_id").
			Scan(&prRows).Error; err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to adjust seller revenue for partial refunds"})
		}
		for _, pr := range prRows {
			partialByOrder[pr.OrderID] = pr.Amount
		}
	}

	var totalRevenue float64
	var grossRevenue float64
	var totalDiscounts float64
	var prevTotals periodTotals
	trendByDay := make(map[string]trendRow)
	for _, row := range deliveredRows {
		net, discShare := allocateSellerOrderDiscount(row.SellerGross, row.OrderSubtotal, row.OrderDiscount, row.CouponCode, row.CouponSellerID, targetSellerID)
		if prAmt := partialByOrder[row.OrderID]; prAmt > 0 {
			orderNet := math.Max(0, row.OrderSubtotal-row.OrderDiscount)
			if orderNet > 0 {
				share := math.Min(net, prAmt*(net/orderNet))
				net = math.Max(0, roundMoney(net-share))
			} else if row.OrderSubtotal > 0 {
				share := math.Min(net, prAmt*(row.SellerGross/row.OrderSubtotal))
				net = math.Max(0, roundMoney(net-share))
			}
		}
		totalRevenue += net
		grossRevenue += roundMoney(row.SellerGross)
		totalDiscounts += discShare
		if !row.DeliveredAt.Before(startDate) && row.DeliveredAt.Before(endExclusive) {
			t := trendByDay[row.Day]
			t.Day = row.Day
			t.Revenue += net
			t.Orders++
			trendByDay[row.Day] = t
		} else if !row.DeliveredAt.Before(prevStart) && row.DeliveredAt.Before(startDate) {
			prevTotals.Revenue += net
			prevTotals.Orders++
		}
	}
	trendRows := make([]trendRow, 0, len(trendByDay))
	for _, t := range trendByDay {
		trendRows = append(trendRows, t)
	}
	revenueTrend := fillRevenueTrendDays(startDate, rangeDays, trendRows)
	periodRev, periodOrders, periodAOV := summarizePeriodFromTrend(revenueTrend)
	prevTotals.Revenue = roundMoney(prevTotals.Revenue)
	prevAOV := 0.0
	if prevTotals.Orders > 0 {
		prevAOV = roundMoney(prevTotals.Revenue / float64(prevTotals.Orders))
	}

	volumeRows := make([]orderVolumeRow, 0)
	if err := database.DB.Table("order_items").
		Select(utcSellerCreated+" AS day, orders.status, COUNT(DISTINCT orders.id) AS count").
		Joins("JOIN orders ON orders.id = order_items.order_id").
		Joins("JOIN products ON products.id = order_items.product_id").
		Where("products.seller_id = ? AND orders.deleted_at IS NULL AND order_items.deleted_at IS NULL AND orders.created_at >= ? AND orders.created_at < ?", targetSellerID, startDate, endExclusive).
		Group("day, orders.status").
		Scan(&volumeRows).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to compute seller order volume trend"})
	}
	ordersTrend := fillOrderVolumeTrend(startDate, rangeDays, volumeRows)

	categoryBreakdown := make([]categorySalesRow, 0)
	if err := database.DB.Table("order_items").
		Select("COALESCE(NULLIF(products.category, ''), 'General') AS category, COALESCE(SUM(order_items.quantity), 0) AS units_sold, COALESCE(SUM(order_items.quantity * order_items.price), 0) AS revenue").
		Joins("JOIN orders ON orders.id = order_items.order_id").
		Joins("JOIN products ON products.id = order_items.product_id").
		Where("products.seller_id = ? AND orders.status = ? AND orders.deleted_at IS NULL AND order_items.deleted_at IS NULL", targetSellerID, "Delivered").
		Group("category").
		Order("revenue DESC, units_sold DESC").
		Scan(&categoryBreakdown).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to compute seller category breakdown"})
	}
	for i := range categoryBreakdown {
		categoryBreakdown[i].Revenue = roundMoney(categoryBreakdown[i].Revenue)
	}

	statusRows := make([]statusCountRow, 0)
	if err := database.DB.Table("order_items").
		Select("orders.status, COUNT(DISTINCT orders.id) AS count").
		Joins("JOIN orders ON orders.id = order_items.order_id").
		Joins("JOIN products ON products.id = order_items.product_id").
		Where("products.seller_id = ? AND orders.deleted_at IS NULL AND order_items.deleted_at IS NULL", targetSellerID).
		Group("orders.status").
		Scan(&statusRows).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to group seller orders"})
	}
	byStatus := map[string]int64{
		"Placed":    0,
		"Packed":    0,
		"Shipped":   0,
		"Delivered": 0,
		"Cancelled": 0,
		"Refunded":  0,
		"Failed":    0,
	}
	var totalOrders int64
	var totalNonFailed int64
	for _, r := range statusRows {
		byStatus[r.Status] = r.Count
		if r.Status != "Failed" {
			totalNonFailed += r.Count
		}
		if r.Status != "Failed" && r.Status != "Cancelled" && r.Status != "Refunded" {
			totalOrders += r.Count
		}
	}

	var productCount int64
	if err := database.DB.Model(&models.Product{}).
		Where("seller_id = ?", targetSellerID).
		Count(&productCount).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count seller products"})
	}

	var totalStock int64
	if err := database.DB.Model(&models.Product{}).
		Select("COALESCE(SUM(stock), 0)").
		Where("seller_id = ?", targetSellerID).
		Scan(&totalStock).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to compute seller stock"})
	}

	outOfStockProducts := make([]models.Product, 0)
	if err := database.DB.Where("seller_id = ? AND stock = ?", targetSellerID, 0).Find(&outOfStockProducts).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch seller out-of-stock products"})
	}

	lowStockProducts := make([]models.Product, 0)
	if err := database.DB.Where("seller_id = ? AND stock > 0 AND low_stock_threshold > 0 AND stock <= low_stock_threshold", targetSellerID).Find(&lowStockProducts).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch seller low-stock products"})
	}

	topProducts := make([]topProductRow, 0)
	if err := database.DB.Table("order_items").
		Select("order_items.product_id, COALESCE(products.title, 'Deleted Product') AS title, SUM(order_items.quantity) AS units_sold, COALESCE(SUM(order_items.quantity * order_items.price), 0) AS revenue").
		Joins("JOIN orders ON orders.id = order_items.order_id").
		Joins("JOIN products ON products.id = order_items.product_id").
		Where("products.seller_id = ? AND orders.status = ? AND orders.deleted_at IS NULL AND order_items.deleted_at IS NULL", targetSellerID, "Delivered").
		Group("order_items.product_id, products.title").
		Order("units_sold DESC, revenue DESC").
		Limit(5).
		Scan(&topProducts).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch seller top products"})
	}
	for i := range topProducts {
		topProducts[i].Revenue = roundMoney(topProducts[i].Revenue)
	}

	return c.JSON(fiber.Map{
		"seller_id":  targetSellerID,
		"range":      rangeKey,
		"range_days": rangeDays,
		"sales": fiber.Map{
			"total_delivered_revenue":   roundMoney(totalRevenue),
			"gross_delivered_revenue":   roundMoney(grossRevenue),
			"total_delivered_discounts": roundMoney(totalDiscounts),
			"period_revenue":            periodRev,
			"previous_period_revenue":   prevTotals.Revenue,
			"revenue_growth_pct":        calcGrowthPct(periodRev, prevTotals.Revenue),
			"period_orders":             periodOrders,
			"previous_period_orders":    prevTotals.Orders,
			"orders_growth_pct":         calcGrowthPct(float64(periodOrders), float64(prevTotals.Orders)),
			"average_order_value":       periodAOV,
			"previous_aov":              prevAOV,
			"aov_growth_pct":            calcGrowthPct(periodAOV, prevAOV),
			"revenue_trend":             revenueTrend,
			"orders_trend":              ordersTrend,
		},
		"orders": fiber.Map{
			"successful_count": totalOrders,
			"failed_count":     byStatus["Failed"],
			"delivered_count":  byStatus["Delivered"],
			"by_status":        byStatus,
		},
		"refunds_and_cancellations": fiber.Map{
			"cancelled_count":                byStatus["Cancelled"],
			"refunded_count":                 byStatus["Refunded"],
			"cancellation_rate_pct":          calcRatePct(byStatus["Cancelled"], totalNonFailed),
			"refund_rate_pct":                calcRatePct(byStatus["Refunded"], totalNonFailed),
			"cancelled_or_refunded_rate_pct": calcRatePct(byStatus["Cancelled"]+byStatus["Refunded"], totalNonFailed),
		},
		"inventory": fiber.Map{
			"product_count":              productCount,
			"total_units_in_stock":       totalStock,
			"out_of_stock_count":         len(outOfStockProducts),
			"out_of_stock_items":         outOfStockProducts,
			"low_stock_threshold":        lowStockThreshold,
			"uses_per_product_threshold": true,
			"low_stock_count":            len(lowStockProducts),
			"low_stock_items":            lowStockProducts,
		},
		"category_breakdown": categoryBreakdown,
		"top_products":       topProducts,
	})
}

func ExportAnalyticsCSV(c *fiber.Ctx) error {
	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	_, _, startDate, endExclusive, _, ok := resolveAnalyticsWindow(c.Query("range"), c.Query("start_date"), c.Query("end_date"))
	if !ok {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid date range"})
	}

	var buf strings.Builder
	w := csv.NewWriter(&buf)

	var exportSellerID *uint
	if userRole == models.RoleSeller {
		id := userID
		exportSellerID = &id
	} else if userRole == models.RoleAdmin {
		if rawSellerID := strings.TrimSpace(c.Query("seller_id")); rawSellerID != "" {
			parsed, parseErr := strconv.ParseUint(rawSellerID, 10, 64)
			if parseErr != nil || parsed == 0 {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid seller_id query parameter"})
			}
			id := uint(parsed)
			exportSellerID = &id
		}
	}

	if exportSellerID != nil {
		_ = w.Write([]string{"date", "order_id", "status", "product_id", "product_title", "category", "quantity", "unit_price", "line_gross"})
		type csvSellerRow struct {
			Day          string
			OrderID      uint
			Status       string
			ProductID    uint
			ProductTitle string
			Category     string
			Quantity     int
			UnitPrice    float64
			LineGross    float64
		}
		var rows []csvSellerRow
		if err := database.DB.Table("order_items").
			Select(utcSellerCreated+" AS day, orders.id AS order_id, orders.status, order_items.product_id, COALESCE(products.title, 'Deleted') AS product_title, COALESCE(NULLIF(products.category, ''), 'General') AS category, order_items.quantity, order_items.price AS unit_price, (order_items.quantity * order_items.price) AS line_gross").
			Joins("JOIN orders ON orders.id = order_items.order_id").
			Joins("JOIN products ON products.id = order_items.product_id").
			Where("products.seller_id = ? AND orders.deleted_at IS NULL AND order_items.deleted_at IS NULL AND orders.created_at >= ? AND orders.created_at < ?", *exportSellerID, startDate, endExclusive).
			Order("orders.created_at DESC, orders.id DESC").
			Scan(&rows).Error; err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to export seller sales CSV"})
		}
		for _, r := range rows {
			_ = w.Write([]string{
				neutralizeCSVCell(r.Day),
				strconv.FormatUint(uint64(r.OrderID), 10),
				neutralizeCSVCell(r.Status),
				strconv.FormatUint(uint64(r.ProductID), 10),
				neutralizeCSVCell(r.ProductTitle),
				neutralizeCSVCell(r.Category),
				strconv.Itoa(r.Quantity),
				fmt.Sprintf("%.2f", r.UnitPrice),
				fmt.Sprintf("%.2f", r.LineGross),
			})
		}
		w.Flush()
		if err := w.Error(); err != nil {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to write CSV export"})
		}
		c.Set("Content-Type", "text/csv; charset=utf-8")
		c.Set("Content-Disposition", `attachment; filename="bazaar-seller-sales.csv"`)
		return c.SendString(buf.String())
	}

	_ = w.Write([]string{"date", "order_id", "status", "subtotal", "discount_amount", "coupon_code", "total_amount"})
	var orders []models.Order
	if err := database.DB.Where("created_at >= ? AND created_at < ?", startDate, endExclusive).
		Order("created_at DESC, id DESC").
		Find(&orders).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to export platform sales CSV"})
	}
	for _, o := range orders {
		_ = w.Write([]string{
			neutralizeCSVCell(o.CreatedAt.UTC().Format("2006-01-02")),
			strconv.FormatUint(uint64(o.ID), 10),
			neutralizeCSVCell(o.Status),
			fmt.Sprintf("%.2f", o.Subtotal),
			fmt.Sprintf("%.2f", o.DiscountAmount),
			neutralizeCSVCell(o.CouponCode),
			fmt.Sprintf("%.2f", o.TotalAmount),
		})
	}
	w.Flush()
	if err := w.Error(); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to write CSV export"})
	}
	c.Set("Content-Type", "text/csv; charset=utf-8")
	c.Set("Content-Disposition", `attachment; filename="bazaar-platform-sales.csv"`)
	return c.SendString(buf.String())
}
