package handlers

import (
	"errors"
	"math"
	"sort"
	"strconv"
	"strings"

	"github.com/gofiber/fiber/v2"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/middleware"
	"github.com/vishwakarmaritu/marketplace/internal/models"
	"gorm.io/gorm"
)

type RecommendedProduct struct {
	ProductWithSummary
	Reason string  `json:"reason"`
	Score  float64 `json:"score"`
}

func parseRecLimit(c *fiber.Ctx, defaultLimit, maxLimit int) int {
	raw := strings.TrimSpace(c.Query("limit"))
	if raw == "" {
		return defaultLimit
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v <= 0 {
		return defaultLimit
	}
	if v > maxLimit {
		return maxLimit
	}
	return v
}

func tokenizeProductText(p models.Product) map[string]bool {
	tokens := make(map[string]bool)
	parts := wordSplitRe.Split(strings.ToLower(p.Title+" "+p.Description), -1)
	for _, tok := range parts {
		if len(tok) < 3 || aiStopWords[tok] {
			continue
		}
		if _, err := strconv.ParseFloat(tok, 64); err == nil {
			continue
		}
		tokens[tok] = true
	}
	return tokens
}

func rankProductRecommendations(
	anchors []models.Product,
	candidates []models.Product,
	coPurchaseCounts map[uint]int64,
	summaries map[uint]ratingSummary,
	salesCounts map[uint]int64,
	excludeIDs map[uint]bool,
	limit int,
) []RecommendedProduct {
	anchorTokens := make(map[string]bool)
	anchorSellers := make(map[uint]bool)
	var avgAnchorPrice float64
	for _, a := range anchors {
		anchorSellers[a.SellerID] = true
		avgAnchorPrice += a.Price
		for tok := range tokenizeProductText(a) {
			anchorTokens[tok] = true
		}
	}
	if len(anchors) > 0 {
		avgAnchorPrice /= float64(len(anchors))
	}

	type scoredCandidate struct {
		product models.Product
		score   float64
		reason  string
	}

	scored := make([]scoredCandidate, 0, len(candidates))
	for _, cand := range candidates {
		if excludeIDs[cand.ID] {
			continue
		}

		score := 0.0
		reason := "Top rated pick"

		coCount := coPurchaseCounts[cand.ID]
		if coCount > 0 {
			score += math.Min(15.0, float64(coCount)*5.0)
			reason = "Frequently bought together"
		}

		if len(anchors) > 0 {
			overlap := 0
			for tok := range tokenizeProductText(cand) {
				if anchorTokens[tok] {
					overlap++
				}
			}
			if overlap > 0 {
				score += math.Min(6.0, float64(overlap)*1.5)
				if coCount == 0 {
					reason = "Similar style & specs"
				}
			}

			if anchorSellers[cand.SellerID] {
				score += 2.0
				if coCount == 0 && overlap == 0 {
					reason = "From the same seller"
				}
			}

			if avgAnchorPrice > 0 {
				ratio := math.Abs(cand.Price-avgAnchorPrice) / avgAnchorPrice
				if ratio <= 0.35 {
					score += 2.0
					if coCount == 0 && overlap == 0 && !anchorSellers[cand.SellerID] {
						reason = "Matches your price range"
					}
				} else if ratio <= 0.60 {
					score += 1.0
				}
			}
		}

		summary := summaries[cand.ID]
		if summary.AverageRating > 0 {
			score += summary.AverageRating * 0.4
			if len(anchors) == 0 && summary.AverageRating >= 4.0 {
				reason = "Top rated pick"
			}
		}

		if units := salesCounts[cand.ID]; units > 0 {
			score += math.Min(4.0, float64(units)*0.5)
			if len(anchors) == 0 {
				reason = "Popular with buyers"
			}
		}

		if cand.Stock > 0 {
			score += 1.5
		}

		scored = append(scored, scoredCandidate{
			product: cand,
			score:   roundMoney(score),
			reason:  reason,
		})
	}

	sort.Slice(scored, func(i, j int) bool {
		if scored[i].score != scored[j].score {
			return scored[i].score > scored[j].score
		}
		if (scored[i].product.Stock > 0) != (scored[j].product.Stock > 0) {
			return scored[i].product.Stock > 0
		}
		return scored[i].product.ID > scored[j].product.ID
	})

	if limit < len(scored) {
		scored = scored[:limit]
	}

	out := make([]RecommendedProduct, 0, len(scored))
	for _, sc := range scored {
		s := summaries[sc.product.ID]
		out = append(out, RecommendedProduct{
			ProductWithSummary: ProductWithSummary{
				Product:       sc.product,
				AverageRating: s.AverageRating,
				ReviewCount:   s.ReviewCount,
			},
			Reason: sc.reason,
			Score:  sc.score,
		})
	}
	return out
}

func loadCoPurchaseCounts(anchorIDs []uint) map[uint]int64 {
	counts := make(map[uint]int64)
	if len(anchorIDs) == 0 {
		return counts
	}

	type pairRow struct {
		ProductID uint
		CoOrders  int64
	}
	var rows []pairRow
	if err := database.DB.Table("order_items AS oi2").
		Select("oi2.product_id, COUNT(DISTINCT oi2.order_id) AS co_orders").
		Joins("JOIN order_items AS oi1 ON oi1.order_id = oi2.order_id AND oi1.deleted_at IS NULL").
		Joins("JOIN orders ON orders.id = oi2.order_id AND orders.deleted_at IS NULL").
		Where("oi1.product_id IN ? AND oi2.product_id NOT IN ? AND oi2.deleted_at IS NULL AND orders.status NOT IN ?", anchorIDs, anchorIDs, []string{"Failed", "Cancelled"}).
		Group("oi2.product_id").
		Scan(&rows).Error; err != nil {
		return counts
	}

	for _, r := range rows {
		counts[r.ProductID] = r.CoOrders
	}
	return counts
}

func loadProductSalesCounts(productIDs []uint) map[uint]int64 {
	counts := make(map[uint]int64, len(productIDs))
	if len(productIDs) == 0 {
		return counts
	}
	type salesRow struct {
		ProductID uint
		UnitsSold int64
	}
	var rows []salesRow
	if err := database.DB.Table("order_items").
		Select("order_items.product_id, COALESCE(SUM(order_items.quantity), 0) AS units_sold").
		Joins("JOIN orders ON orders.id = order_items.order_id AND orders.deleted_at IS NULL").
		Where("order_items.product_id IN ? AND order_items.deleted_at IS NULL AND orders.status NOT IN ?", productIDs, []string{"Failed", "Cancelled"}).
		Group("order_items.product_id").
		Scan(&rows).Error; err != nil {
		return counts
	}
	for _, r := range rows {
		counts[r.ProductID] = r.UnitsSold
	}
	return counts
}

func attachSellerNames(items []RecommendedProduct) {
	sellerIDs := make([]uint, 0, len(items))
	for _, item := range items {
		sellerIDs = append(sellerIDs, item.SellerID)
	}
	names := loadSellerNames(sellerIDs)
	for i := range items {
		items[i].SellerName = names[items[i].SellerID]
	}
}

func GetProductRecommendations(c *fiber.Ctx) error {
	productID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid product ID"})
	}
	limit := parseRecLimit(c, 4, 12)

	var anchor models.Product
	if err := database.DB.First(&anchor, productID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Product not found"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch product"})
	}

	candidates := make([]models.Product, 0)
	if err := database.DB.Where("id != ?", productID).Order("created_at DESC, id DESC").Limit(200).Find(&candidates).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to load recommendations"})
	}
	if len(candidates) == 0 {
		return c.JSON(fiber.Map{"items": []RecommendedProduct{}, "strategy": "similar_and_copurchased"})
	}

	candIDs := make([]uint, 0, len(candidates))
	for _, p := range candidates {
		candIDs = append(candIDs, p.ID)
	}
	summaries, err := loadRatingSummaries(candIDs)
	if err != nil {
		summaries = map[uint]ratingSummary{}
	}
	coCounts := loadCoPurchaseCounts([]uint{productID})
	salesCounts := loadProductSalesCounts(candIDs)

	exclude := map[uint]bool{productID: true}
	items := rankProductRecommendations([]models.Product{anchor}, candidates, coCounts, summaries, salesCounts, exclude, limit)
	attachSellerNames(items)

	return c.JSON(fiber.Map{
		"items":    items,
		"strategy": "similar_and_copurchased",
	})
}

func GetPersonalizedRecommendations(c *fiber.Ctx) error {
	limit := parseRecLimit(c, 4, 12)
	userID, userRole, authErr := middleware.GetAuthUser(c)

	anchorIDSet := make(map[uint]bool)
	excludeIDs := make(map[uint]bool)
	strategy := "popular_and_top_rated"

	if authErr == nil && userRole == models.RoleBuyer && userID > 0 {
		var wishlistIDs []uint
		_ = database.DB.Model(&models.WishlistItem{}).
			Where("user_id = ?", userID).
			Pluck("product_id", &wishlistIDs).Error
		for _, id := range wishlistIDs {
			anchorIDSet[id] = true
			excludeIDs[id] = true
		}

		var orderedIDs []uint
		_ = database.DB.Table("order_items").
			Joins("JOIN orders ON orders.id = order_items.order_id AND orders.deleted_at IS NULL").
			Where("orders.buyer_id = ? AND order_items.deleted_at IS NULL AND orders.status NOT IN ?", userID, []string{"Failed", "Cancelled"}).
			Distinct("order_items.product_id").
			Pluck("order_items.product_id", &orderedIDs).Error
		for _, id := range orderedIDs {
			anchorIDSet[id] = true
			excludeIDs[id] = true
		}
	}

	candidates := make([]models.Product, 0)
	if err := database.DB.Order("created_at DESC, id DESC").Limit(200).Find(&candidates).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to load recommendations"})
	}
	if len(candidates) == 0 {
		return c.JSON(fiber.Map{"items": []RecommendedProduct{}, "strategy": strategy})
	}

	anchors := make([]models.Product, 0, len(anchorIDSet))
	anchorIDs := make([]uint, 0, len(anchorIDSet))
	candIDs := make([]uint, 0, len(candidates))
	for _, p := range candidates {
		candIDs = append(candIDs, p.ID)
		if anchorIDSet[p.ID] {
			anchors = append(anchors, p)
			anchorIDs = append(anchorIDs, p.ID)
		}
	}

	// If excluding everything leaves fewer than requested, fall back to only excluding wishlist items.
	if len(candidates)-len(excludeIDs) < limit && authErr == nil && userRole == models.RoleBuyer && userID > 0 {
		var wishlistIDs []uint
		_ = database.DB.Model(&models.WishlistItem{}).
			Where("user_id = ?", userID).
			Pluck("product_id", &wishlistIDs).Error
		excludeIDs = make(map[uint]bool, len(wishlistIDs))
		for _, id := range wishlistIDs {
			excludeIDs[id] = true
		}
	}

	summaries, err := loadRatingSummaries(candIDs)
	if err != nil {
		summaries = map[uint]ratingSummary{}
	}
	salesCounts := loadProductSalesCounts(candIDs)
	var coCounts map[uint]int64
	if len(anchorIDs) > 0 {
		coCounts = loadCoPurchaseCounts(anchorIDs)
		strategy = "personalized"
	} else {
		coCounts = map[uint]int64{}
	}

	items := rankProductRecommendations(anchors, candidates, coCounts, summaries, salesCounts, excludeIDs, limit)
	attachSellerNames(items)

	return c.JSON(fiber.Map{
		"items":    items,
		"strategy": strategy,
	})
}
