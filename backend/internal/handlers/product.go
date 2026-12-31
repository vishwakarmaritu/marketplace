package handlers

import (
	"errors"
	"net/url"
	"strconv"
	"strings"

	"github.com/gofiber/fiber/v2"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/middleware"
	"github.com/vishwakarmaritu/marketplace/internal/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type ProductRequest struct {
	Title             string  `json:"title"`
	Description       string  `json:"description"`
	Category          string  `json:"category"`
	SKU               string  `json:"sku"`
	ImageURL          string  `json:"image_url"`
	Price             float64 `json:"price"`
	Stock             int     `json:"stock"`
	LowStockThreshold *int    `json:"low_stock_threshold"`
}

type UpdateProductRequest struct {
	Title             *string  `json:"title"`
	Description       *string  `json:"description"`
	Category          *string  `json:"category"`
	SKU               *string  `json:"sku"`
	ImageURL          *string  `json:"image_url"`
	Price             *float64 `json:"price"`
	Stock             *int     `json:"stock"`
	LowStockThreshold *int     `json:"low_stock_threshold"`
}

func normalizeCategory(raw string) string {
	cat := strings.TrimSpace(raw)
	if cat == "" {
		return "General"
	}
	runes := []rune(cat)
	if len(runes) > 60 {
		return strings.TrimSpace(string(runes[:60]))
	}
	return cat
}

func validateImageURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	if len(trimmed) > 500 {
		return "", errors.New("image_url must be 500 characters or fewer")
	}
	if strings.HasPrefix(trimmed, "/") && !strings.HasPrefix(trimmed, "//") {
		return trimmed, nil
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", errors.New("image_url must be a valid http(s) URL or relative path")
	}
	return trimmed, nil
}

type ProductWithSummary struct {
	models.Product
	AverageRating float64 `json:"average_rating"`
	ReviewCount   int64   `json:"review_count"`
	SellerName    string  `json:"seller_name,omitempty"`
}

type ratingSummary struct {
	ProductID     uint
	AverageRating float64
	ReviewCount   int64
}

func loadRatingSummaries(productIDs []uint) (map[uint]ratingSummary, error) {
	result := make(map[uint]ratingSummary, len(productIDs))
	if len(productIDs) == 0 {
		return result, nil
	}

	var rows []ratingSummary
	if err := database.DB.Model(&models.Review{}).
		Select("product_id, COALESCE(AVG(rating), 0) AS average_rating, COUNT(*) AS review_count").
		Where("product_id IN ?", productIDs).
		Group("product_id").
		Scan(&rows).Error; err != nil {
		return nil, err
	}

	for _, row := range rows {
		row.AverageRating = roundMoney(row.AverageRating)
		result[row.ProductID] = row
	}
	return result, nil
}

type sellerNameRow struct {
	ID   uint
	Name string
}

func loadSellerNames(sellerIDs []uint) map[uint]string {
	result := make(map[uint]string, len(sellerIDs))
	if len(sellerIDs) == 0 {
		return result
	}

	seen := make(map[uint]bool, len(sellerIDs))
	unique := make([]uint, 0, len(sellerIDs))
	for _, id := range sellerIDs {
		if id > 0 && !seen[id] {
			seen[id] = true
			unique = append(unique, id)
		}
	}
	if len(unique) == 0 {
		return result
	}

	var rows []sellerNameRow
	if err := database.DB.Unscoped().Model(&models.User{}).
		Select("id, name").
		Where("id IN ?", unique).
		Scan(&rows).Error; err != nil {
		return result
	}
	for _, row := range rows {
		result[row.ID] = row.Name
	}
	return result
}

func enrichProducts(products []models.Product) ([]ProductWithSummary, error) {
	ids := make([]uint, 0, len(products))
	sellerIDs := make([]uint, 0, len(products))
	for _, p := range products {
		ids = append(ids, p.ID)
		sellerIDs = append(sellerIDs, p.SellerID)
	}

	summaries, err := loadRatingSummaries(ids)
	if err != nil {
		return nil, err
	}
	sellerNames := loadSellerNames(sellerIDs)

	out := make([]ProductWithSummary, 0, len(products))
	for _, p := range products {
		s := summaries[p.ID]
		out = append(out, ProductWithSummary{
			Product:       p,
			AverageRating: s.AverageRating,
			ReviewCount:   s.ReviewCount,
			SellerName:    sellerNames[p.SellerID],
		})
	}
	return out, nil
}

func CreateProduct(c *fiber.Ctx) error {
	sellerID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req ProductRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}

	title := strings.TrimSpace(req.Title)
	if title == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Product title is required"})
	}
	if !isFinite(req.Price) || roundMoney(req.Price) <= 0 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Price must be greater than 0"})
	}
	if req.Stock < 0 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Stock cannot be negative"})
	}
	threshold := lowStockThreshold
	if req.LowStockThreshold != nil {
		if *req.LowStockThreshold < 0 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Low stock threshold cannot be negative"})
		}
		threshold = *req.LowStockThreshold
	}

	imageURL, imgErr := validateImageURL(req.ImageURL)
	if imgErr != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": imgErr.Error()})
	}

	sku := strings.TrimSpace(req.SKU)
	if len(sku) > 60 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "SKU must be 60 characters or fewer"})
	}

	product := models.Product{
		Title:             title,
		Description:       strings.TrimSpace(req.Description),
		Category:          normalizeCategory(req.Category),
		SKU:               sku,
		ImageURL:          imageURL,
		Price:             roundMoney(req.Price),
		Stock:             req.Stock,
		LowStockThreshold: threshold,
		SellerID:          sellerID,
	}

	var alertTransition string
	if err := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&product).Error; err != nil {
			return err
		}
		var syncErr error
		alertTransition, syncErr = syncLowStockAlert(tx, product)
		return syncErr
	}); err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to create product"})
	}

	if alertTransition != "" {
		go notifyLowStockTransitions([]stockAlertTransition{{Product: product, AlertType: alertTransition}})
	}

	return c.Status(fiber.StatusCreated).JSON(product)
}

func GetProductCategories(c *fiber.Ctx) error {
	categories := make([]string, 0)
	if err := database.DB.Model(&models.Product{}).
		Where("category <> ''").
		Distinct("category").
		Order("category ASC").
		Pluck("category", &categories).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch categories"})
	}
	return c.JSON(fiber.Map{"categories": categories})
}

func GetProducts(c *fiber.Ctx) error {
	page, limit, offset := parsePagination(c, 12, 100)
	searchQuery := strings.TrimSpace(c.Query("search"))
	categoryFilter := strings.TrimSpace(c.Query("category"))
	inStockRaw := strings.ToLower(strings.TrimSpace(c.Query("in_stock")))
	sortParam := strings.ToLower(strings.TrimSpace(c.Query("sort")))

	query := database.DB.Model(&models.Product{})
	if searchQuery != "" {
		like := "%" + escapeLikePattern(searchQuery) + "%"
		ftsExpr := `to_tsvector('english', coalesce(products.title, '') || ' ' || coalesce(products.description, '') || ' ' || coalesce(products.category, '') || ' ' || coalesce(products.sku, '')) @@ websearch_to_tsquery('english', ?)`
		query = query.Where(
			ftsExpr+` OR products.title ILIKE ? ESCAPE '\' OR products.description ILIKE ? ESCAPE '\' OR products.sku ILIKE ? ESCAPE '\'`,
			searchQuery, like, like, like,
		)
	}
	if categoryFilter != "" {
		query = query.Where("LOWER(products.category) = LOWER(?)", categoryFilter)
	}
	if rawSellerID := strings.TrimSpace(c.Query("seller_id")); rawSellerID != "" {
		parsedID, parseErr := strconv.ParseUint(rawSellerID, 10, 64)
		if parseErr != nil || parsedID == 0 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid seller_id query parameter"})
		}
		query = query.Where("products.seller_id = ?", uint(parsedID))
	}

	var minPrice *float64
	if raw := strings.TrimSpace(c.Query("min_price")); raw != "" {
		v, err := strconv.ParseFloat(raw, 64)
		if err != nil || !isFinite(v) || v < 0 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid min_price query parameter"})
		}
		minPrice = &v
		query = query.Where("products.price >= ?", v)
	}

	var maxPrice *float64
	if raw := strings.TrimSpace(c.Query("max_price")); raw != "" {
		v, err := strconv.ParseFloat(raw, 64)
		if err != nil || !isFinite(v) || v < 0 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid max_price query parameter"})
		}
		maxPrice = &v
		query = query.Where("products.price <= ?", v)
	}

	if minPrice != nil && maxPrice != nil && *minPrice > *maxPrice {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "min_price cannot exceed max_price"})
	}

	if inStockRaw == "true" || inStockRaw == "1" {
		query = query.Where("products.stock > 0")
	} else if inStockRaw == "false" || inStockRaw == "0" {
		query = query.Where("products.stock = 0")
	}

	var total int64
	if err := query.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count products"})
	}

	listQuery := query.Session(&gorm.Session{})
	orderClause := "products.created_at DESC, products.id DESC"
	switch sortParam {
	case "", "newest":
		orderClause = "products.created_at DESC, products.id DESC"
	case "price_asc":
		orderClause = "products.price ASC, products.id ASC"
	case "price_desc":
		orderClause = "products.price DESC, products.id DESC"
	case "rating_desc":
		listQuery = listQuery.Joins("LEFT JOIN (SELECT product_id, AVG(rating) AS avg_rating, COUNT(*) AS rev_count FROM reviews WHERE deleted_at IS NULL GROUP BY product_id) r_agg ON r_agg.product_id = products.id")
		orderClause = "COALESCE(r_agg.avg_rating, 0) DESC, COALESCE(r_agg.rev_count, 0) DESC, products.id DESC"
	case "popular":
		listQuery = listQuery.Joins("LEFT JOIN (SELECT oi.product_id, SUM(oi.quantity) AS units_sold FROM order_items oi JOIN orders o ON o.id = oi.order_id AND o.deleted_at IS NULL WHERE oi.deleted_at IS NULL AND o.status NOT IN ('Failed', 'Cancelled') GROUP BY oi.product_id) s_agg ON s_agg.product_id = products.id")
		orderClause = "COALESCE(s_agg.units_sold, 0) DESC, products.created_at DESC, products.id DESC"
	default:
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid sort parameter. Allowed: newest, price_asc, price_desc, rating_desc, popular"})
	}

	products := make([]models.Product, 0)
	if err := listQuery.Select("products.*").Order(orderClause).Limit(limit).Offset(offset).Find(&products).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch products"})
	}

	items, err := enrichProducts(products)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to load product ratings"})
	}

	return c.JSON(fiber.Map{
		"items": items,
		"total": total,
		"page":  page,
		"limit": limit,
	})
}

func GetProductByID(c *fiber.Ctx) error {
	productID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid product ID"})
	}

	var product models.Product
	if err := database.DB.First(&product, productID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Product not found"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch product"})
	}

	summaries, err := loadRatingSummaries([]uint{product.ID})
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to load product rating"})
	}

	sellerNames := loadSellerNames([]uint{product.SellerID})
	s := summaries[product.ID]
	return c.JSON(ProductWithSummary{
		Product:       product,
		AverageRating: s.AverageRating,
		ReviewCount:   s.ReviewCount,
		SellerName:    sellerNames[product.SellerID],
	})
}

func GetSellerProducts(c *fiber.Ctx) error {
	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	page, limit, offset := parsePagination(c, 20, 100)
	searchQuery := strings.TrimSpace(c.Query("search"))
	inStockRaw := strings.ToLower(strings.TrimSpace(c.Query("in_stock")))

	query := database.DB.Model(&models.Product{})
	if userRole == models.RoleSeller {
		query = query.Where("seller_id = ?", userID)
	} else if rawSellerID := strings.TrimSpace(c.Query("seller_id")); rawSellerID != "" {
		parsedID, parseErr := strconv.ParseUint(rawSellerID, 10, 64)
		if parseErr != nil || parsedID == 0 {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid seller_id query parameter"})
		}
		query = query.Where("seller_id = ?", uint(parsedID))
	}

	if searchQuery != "" {
		like := "%" + escapeLikePattern(searchQuery) + "%"
		ftsExpr := `to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, '') || ' ' || coalesce(category, '') || ' ' || coalesce(sku, '')) @@ websearch_to_tsquery('english', ?)`
		query = query.Where(
			ftsExpr+` OR title ILIKE ? ESCAPE '\' OR description ILIKE ? ESCAPE '\' OR sku ILIKE ? ESCAPE '\'`,
			searchQuery, like, like, like,
		)
	}
	if inStockRaw == "true" || inStockRaw == "1" {
		query = query.Where("stock > 0")
	} else if inStockRaw == "false" || inStockRaw == "0" {
		query = query.Where("stock = 0")
	}

	var total int64
	if err := query.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to count products"})
	}

	products := make([]models.Product, 0)
	if err := query.Session(&gorm.Session{}).Order("created_at DESC, id DESC").Limit(limit).Offset(offset).Find(&products).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch products"})
	}

	items, err := enrichProducts(products)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to load product ratings"})
	}

	return c.JSON(fiber.Map{
		"items": items,
		"total": total,
		"page":  page,
		"limit": limit,
	})
}

func ManageProduct(c *fiber.Ctx) error {
	productID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid product ID"})
	}

	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	if c.Method() == fiber.MethodDelete {
		err = database.DB.Transaction(func(tx *gorm.DB) error {
			var product models.Product
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&product, productID).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return newHTTPError(fiber.StatusNotFound, "Product not found")
				}
				return err
			}
			if userRole != models.RoleAdmin && product.SellerID != userID {
				return newHTTPError(fiber.StatusForbidden, "Forbidden: You can only manage your own products")
			}
			if err := resolveProductAlerts(tx, product.ID); err != nil {
				return err
			}
			return tx.Delete(&product).Error
		})
		if err != nil {
			return respondHTTPError(c, err, "Failed to delete product")
		}
		return c.JSON(fiber.Map{"message": "Product deleted successfully"})
	}

	if c.Method() == fiber.MethodPut {
		var req UpdateProductRequest
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
		}

		if req.Title == nil && req.Description == nil && req.Category == nil && req.SKU == nil && req.ImageURL == nil && req.Price == nil && req.Stock == nil && req.LowStockThreshold == nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "At least one field must be provided for update"})
		}

		updates := make(map[string]interface{})
		if req.Title != nil {
			title := strings.TrimSpace(*req.Title)
			if title == "" {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Product title cannot be empty"})
			}
			updates["title"] = title
		}
		if req.Description != nil {
			updates["description"] = strings.TrimSpace(*req.Description)
		}
		if req.Category != nil {
			updates["category"] = normalizeCategory(*req.Category)
		}
		if req.SKU != nil {
			sku := strings.TrimSpace(*req.SKU)
			if len(sku) > 60 {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "SKU must be 60 characters or fewer"})
			}
			updates["sku"] = sku
		}
		if req.ImageURL != nil {
			imgURL, imgErr := validateImageURL(*req.ImageURL)
			if imgErr != nil {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": imgErr.Error()})
			}
			updates["image_url"] = imgURL
		}
		if req.Price != nil {
			if !isFinite(*req.Price) || roundMoney(*req.Price) <= 0 {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Price must be greater than 0"})
			}
			updates["price"] = roundMoney(*req.Price)
		}
		if req.Stock != nil {
			if *req.Stock < 0 {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Stock cannot be negative"})
			}
			updates["stock"] = *req.Stock
		}
		if req.LowStockThreshold != nil {
			if *req.LowStockThreshold < 0 {
				return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Low stock threshold cannot be negative"})
			}
			updates["low_stock_threshold"] = *req.LowStockThreshold
		}

		var updated models.Product
		var alertTransition string
		err = database.DB.Transaction(func(tx *gorm.DB) error {
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&updated, productID).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return newHTTPError(fiber.StatusNotFound, "Product not found")
				}
				return err
			}
			if userRole != models.RoleAdmin && updated.SellerID != userID {
				return newHTTPError(fiber.StatusForbidden, "Forbidden: You can only manage your own products")
			}
			if err := tx.Model(&updated).Updates(updates).Error; err != nil {
				return err
			}
			if err := tx.First(&updated, productID).Error; err != nil {
				return err
			}
			var syncErr error
			alertTransition, syncErr = syncLowStockAlert(tx, updated)
			return syncErr
		})
		if err != nil {
			return respondHTTPError(c, err, "Failed to update product")
		}
		if alertTransition != "" {
			go notifyLowStockTransitions([]stockAlertTransition{{Product: updated, AlertType: alertTransition}})
		}
		return c.JSON(updated)
	}

	return c.Status(fiber.StatusMethodNotAllowed).JSON(fiber.Map{"error": "Method not allowed"})
}
