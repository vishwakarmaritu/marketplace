package handlers

import (
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gofiber/fiber/v2"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/middleware"
	"github.com/vishwakarmaritu/marketplace/internal/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type ReviewRequest struct {
	Rating  int    `json:"rating"`
	Comment string `json:"comment"`
}

type ReviewResponse struct {
	ID              uint       `json:"id"`
	ProductID       uint       `json:"product_id"`
	BuyerID         uint       `json:"buyer_id"`
	BuyerName       string     `json:"buyer_name"`
	Rating          int        `json:"rating"`
	Comment         string     `json:"comment"`
	HelpfulCount    int        `json:"helpful_count"`
	ViewerHelpful   bool       `json:"viewer_helpful"`
	SellerReply     string     `json:"seller_reply"`
	SellerRepliedAt *time.Time `json:"seller_replied_at,omitempty"`
	CreatedAt       time.Time  `json:"created_at"`
	UpdatedAt       time.Time  `json:"updated_at"`
}

type SellerReplyRequest struct {
	Reply string `json:"reply"`
}

func CreateReview(c *fiber.Ctx) error {
	productID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid product ID"})
	}

	buyerID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req ReviewRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}

	if req.Rating < 1 || req.Rating > 5 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Rating must be between 1 and 5 stars"})
	}
	comment := strings.TrimSpace(req.Comment)
	if utf8.RuneCountInString(comment) > maxReviewRunes {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": fmt.Sprintf("Review comment must be %d characters or fewer", maxReviewRunes),
		})
	}

	var product models.Product
	if err := database.DB.First(&product, productID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Product not found"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch product"})
	}

	// Verified purchase rule: buyer must have a Delivered order containing this product.
	var deliveredCount int64
	if err := database.DB.Table("orders").
		Joins("JOIN order_items ON order_items.order_id = orders.id").
		Where(
			"orders.buyer_id = ? AND orders.status = ? AND order_items.product_id = ? AND orders.deleted_at IS NULL AND order_items.deleted_at IS NULL",
			buyerID, "Delivered", productID,
		).
		Count(&deliveredCount).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to verify purchase history"})
	}
	if deliveredCount == 0 {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
			"error": "You can only review products from delivered orders",
		})
	}

	review := models.Review{
		ProductID: productID,
		BuyerID:   buyerID,
		Rating:    req.Rating,
		Comment:   comment,
	}

	if err := database.DB.Create(&review).Error; err != nil {
		if isUniqueViolation(err) {
			return c.Status(fiber.StatusConflict).JSON(fiber.Map{
				"error": "You have already reviewed this product. Edit your existing review instead.",
			})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to save review"})
	}

	return c.Status(fiber.StatusCreated).JSON(fiber.Map{
		"message": "Review added successfully",
		"review":  review,
	})
}

func GetProductReviews(c *fiber.Ctx) error {
	productID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid product ID"})
	}

	var product models.Product
	if err := database.DB.Select("id").First(&product, productID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Product not found"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch product"})
	}

	page, limit, offset := parsePagination(c, 10, 100)
	sortParam := strings.ToLower(strings.TrimSpace(c.Query("sort")))
	orderClause := "reviews.created_at DESC, reviews.id DESC"
	switch sortParam {
	case "", "newest":
		orderClause = "reviews.created_at DESC, reviews.id DESC"
	case "helpful":
		orderClause = "reviews.helpful_count DESC, reviews.created_at DESC, reviews.id DESC"
	case "rating_desc":
		orderClause = "reviews.rating DESC, reviews.created_at DESC, reviews.id DESC"
	case "rating_asc":
		orderClause = "reviews.rating ASC, reviews.created_at DESC, reviews.id DESC"
	default:
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid sort parameter. Allowed: newest, helpful, rating_desc, rating_asc"})
	}

	type aggRow struct {
		Total     int64
		AvgRating float64
	}
	var agg aggRow
	if err := database.DB.Model(&models.Review{}).
		Select("COUNT(*) AS total, COALESCE(AVG(rating), 0) AS avg_rating").
		Where("product_id = ?", productID).
		Scan(&agg).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to summarize reviews"})
	}

	reviews := make([]ReviewResponse, 0)
	if err := database.DB.Table("reviews").
		Select("reviews.id, reviews.product_id, reviews.buyer_id, COALESCE(users.name, 'Customer') AS buyer_name, reviews.rating, reviews.comment, reviews.helpful_count, reviews.seller_reply, reviews.seller_replied_at, reviews.created_at, reviews.updated_at").
		Joins("LEFT JOIN users ON users.id = reviews.buyer_id").
		Where("reviews.product_id = ? AND reviews.deleted_at IS NULL", productID).
		Order(orderClause).
		Limit(limit).Offset(offset).
		Scan(&reviews).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch reviews"})
	}

	var myReview *ReviewResponse
	canReview := false
	if viewerID, viewerRole, authErr := middleware.GetAuthUser(c); authErr == nil && viewerID > 0 {
		if len(reviews) > 0 {
			reviewIDs := make([]uint, 0, len(reviews))
			for _, r := range reviews {
				reviewIDs = append(reviewIDs, r.ID)
			}
			var votedIDs []uint
			_ = database.DB.Model(&models.ReviewVote{}).
				Where("user_id = ? AND review_id IN ?", viewerID, reviewIDs).
				Pluck("review_id", &votedIDs).Error
			votedSet := make(map[uint]bool, len(votedIDs))
			for _, id := range votedIDs {
				votedSet[id] = true
			}
			for i := range reviews {
				reviews[i].ViewerHelpful = votedSet[reviews[i].ID]
			}
		}

		if viewerRole == models.RoleBuyer {
			var ownReview ReviewResponse
			if err := database.DB.Table("reviews").
				Select("reviews.id, reviews.product_id, reviews.buyer_id, COALESCE(users.name, 'Customer') AS buyer_name, reviews.rating, reviews.comment, reviews.helpful_count, reviews.seller_reply, reviews.seller_replied_at, reviews.created_at, reviews.updated_at").
				Joins("LEFT JOIN users ON users.id = reviews.buyer_id").
				Where("reviews.product_id = ? AND reviews.buyer_id = ? AND reviews.deleted_at IS NULL", productID, viewerID).
				First(&ownReview).Error; err == nil {
				myReview = &ownReview
			}

			var deliveredCount int64
			if err := database.DB.Table("orders").
				Joins("JOIN order_items ON order_items.order_id = orders.id").
				Where(
					"orders.buyer_id = ? AND orders.status = ? AND order_items.product_id = ? AND orders.deleted_at IS NULL AND order_items.deleted_at IS NULL",
					viewerID, "Delivered", productID,
				).
				Count(&deliveredCount).Error; err == nil && deliveredCount > 0 {
				canReview = true
			}
		}
	}

	return c.JSON(fiber.Map{
		"product_id":     productID,
		"average_rating": roundMoney(agg.AvgRating),
		"review_count":   agg.Total,
		"total":          agg.Total,
		"page":           page,
		"limit":          limit,
		"reviews":        reviews,
		"my_review":      myReview,
		"can_review":     canReview,
	})
}

func ReplyToReview(c *fiber.Ctx) error {
	productID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid product ID"})
	}
	reviewID, err := parsePositiveUintParam(c, "reviewId")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid review ID"})
	}
	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req SellerReplyRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}
	reply := strings.TrimSpace(req.Reply)
	if reply == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Reply cannot be empty"})
	}
	if len(reply) > 1000 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Reply must be 1000 characters or fewer"})
	}

	var product models.Product
	if err := database.DB.First(&product, productID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Product not found"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch product"})
	}
	if userRole != models.RoleAdmin && product.SellerID != userID {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Forbidden: Only the product's seller or an admin can reply"})
	}

	var review models.Review
	if err := database.DB.Where("id = ? AND product_id = ?", reviewID, productID).First(&review).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Review not found"})
		}
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to fetch review"})
	}

	now := time.Now()
	review.SellerReply = reply
	review.SellerRepliedAt = &now
	if err := database.DB.Model(&review).Updates(map[string]interface{}{
		"seller_reply":      reply,
		"seller_replied_at": now,
	}).Error; err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to save seller reply"})
	}

	return c.JSON(fiber.Map{
		"message": "Reply published",
		"review":  review,
	})
}

func ToggleReviewHelpful(c *fiber.Ctx) error {
	productID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid product ID"})
	}
	reviewID, err := parsePositiveUintParam(c, "reviewId")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid review ID"})
	}
	userID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var helpful bool
	var count int
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		var review models.Review
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND product_id = ?", reviewID, productID).
			First(&review).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Review not found")
			}
			return err
		}

		var existing models.ReviewVote
		findErr := tx.Where("review_id = ? AND user_id = ?", reviewID, userID).First(&existing).Error
		if errors.Is(findErr, gorm.ErrRecordNotFound) {
			if err := tx.Create(&models.ReviewVote{ReviewID: reviewID, UserID: userID}).Error; err != nil {
				if isUniqueViolation(err) {
					return newHTTPError(fiber.StatusConflict, "Vote update conflicted; please try again")
				}
				return err
			}
			if err := tx.Model(&review).Update("helpful_count", gorm.Expr("helpful_count + 1")).Error; err != nil {
				return err
			}
			helpful = true
		} else if findErr != nil {
			return findErr
		} else {
			if err := tx.Unscoped().Delete(&existing).Error; err != nil {
				return err
			}
			if err := tx.Model(&review).Update("helpful_count", gorm.Expr("GREATEST(helpful_count - 1, 0)")).Error; err != nil {
				return err
			}
			helpful = false
		}

		var fresh models.Review
		if err := tx.Select("helpful_count").First(&fresh, reviewID).Error; err != nil {
			return err
		}
		count = fresh.HelpfulCount
		return nil
	})
	if err != nil {
		return respondHTTPError(c, err, "Failed to update helpful vote")
	}

	return c.JSON(fiber.Map{
		"review_id":     reviewID,
		"helpful":       helpful,
		"helpful_count": count,
	})
}

func UpdateReview(c *fiber.Ctx) error {
	productID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid product ID"})
	}
	reviewID, err := parsePositiveUintParam(c, "reviewId")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid review ID"})
	}

	buyerID, _, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var req ReviewRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request body"})
	}
	if req.Rating < 1 || req.Rating > 5 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Rating must be between 1 and 5 stars"})
	}
	comment := strings.TrimSpace(req.Comment)
	if utf8.RuneCountInString(comment) > maxReviewRunes {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": fmt.Sprintf("Review comment must be %d characters or fewer", maxReviewRunes),
		})
	}

	var review models.Review
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND product_id = ?", reviewID, productID).
			First(&review).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Review not found")
			}
			return err
		}

		if review.BuyerID != buyerID {
			return newHTTPError(fiber.StatusForbidden, "Forbidden: You can only edit your own review")
		}

		if err := tx.Model(&review).Updates(map[string]interface{}{
			"rating":  req.Rating,
			"comment": comment,
		}).Error; err != nil {
			return err
		}
		return tx.First(&review, reviewID).Error
	})
	if err != nil {
		return respondHTTPError(c, err, "Failed to update review")
	}

	return c.JSON(fiber.Map{
		"message": "Review updated successfully",
		"review":  review,
	})
}

func DeleteReview(c *fiber.Ctx) error {
	productID, err := parsePositiveUintParam(c, "id")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid product ID"})
	}
	reviewID, err := parsePositiveUintParam(c, "reviewId")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid review ID"})
	}

	userID, userRole, err := middleware.GetAuthUser(c)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	// Hard-delete review and its votes atomically so the buyer can submit a new review later
	// without colliding on idx_review_product_buyer or leaving orphaned review_votes.
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		var review models.Review
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND product_id = ?", reviewID, productID).
			First(&review).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newHTTPError(fiber.StatusNotFound, "Review not found")
			}
			return err
		}
		if userRole != models.RoleAdmin && review.BuyerID != userID {
			return newHTTPError(fiber.StatusForbidden, "Forbidden: You can only delete your own review")
		}
		if err := tx.Unscoped().Where("review_id = ?", review.ID).Delete(&models.ReviewVote{}).Error; err != nil {
			return err
		}
		return tx.Unscoped().Delete(&review).Error
	})
	if err != nil {
		return respondHTTPError(c, err, "Failed to delete review")
	}

	return c.JSON(fiber.Map{"message": "Review deleted successfully"})
}
