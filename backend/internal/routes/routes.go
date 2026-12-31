package routes

import (
	"context"
	"time"

	"github.com/gofiber/contrib/websocket"
	"github.com/gofiber/fiber/v2"
	"github.com/vishwakarmaritu/marketplace/internal/database"
	"github.com/vishwakarmaritu/marketplace/internal/handlers"
	"github.com/vishwakarmaritu/marketplace/internal/middleware"
	"github.com/vishwakarmaritu/marketplace/internal/models"
)

func RegisterRoutes(app *fiber.App) {
	api := app.Group("/api")

	requireAuth := middleware.RequireRole()
	requireBuyer := middleware.RequireRole(models.RoleBuyer)
	requireSellerOrAdmin := middleware.RequireRole(models.RoleSeller, models.RoleAdmin)
	requireOpsOrAdmin := middleware.RequireRole(models.RoleOperations, models.RoleAdmin)
	requireBuyerOrAdmin := middleware.RequireRole(models.RoleBuyer, models.RoleAdmin)
	requireBuyerOrSeller := middleware.RequireRole(models.RoleBuyer, models.RoleSeller)
	requireSeller := middleware.RequireRole(models.RoleSeller)
	requireOrderCanceller := middleware.RequireRole(models.RoleBuyer, models.RoleOperations, models.RoleAdmin)
	requireOrderViewer := middleware.RequireRole(models.RoleBuyer, models.RoleSeller, models.RoleOperations, models.RoleAdmin)
	requireAnalyticsExporter := middleware.RequireRole(models.RoleSeller, models.RoleOperations, models.RoleAdmin)

	// Public routes
	api.Get("/health", func(c *fiber.Ctx) error {
		return c.JSON(fiber.Map{"status": "healthy"})
	})
	api.Get("/readyz", func(c *fiber.Ctx) error {
		ctx, cancel := context.WithTimeout(c.UserContext(), 2*time.Second)
		defer cancel()
		if err := database.Ping(ctx); err != nil {
			return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{
				"status":   "unready",
				"database": "down",
			})
		}
		return c.JSON(fiber.Map{
			"status":   "ready",
			"database": "up",
		})
	})
	loginLimiter := middleware.RateLimit(20, time.Minute, "Too many authentication attempts. Please wait a minute and try again.")
	signupLimiter := middleware.RateLimit(10, time.Minute, "Too many signup attempts. Please wait a minute and try again.")
	passwordChangeLimiter := middleware.RateLimit(10, time.Minute, "Too many password change attempts. Please wait a minute and try again.")

	api.Post("/auth/signup", signupLimiter, handlers.Signup)
	api.Post("/auth/login", loginLimiter, handlers.Login)
	api.Post("/auth/logout", middleware.OptionalAuth(), handlers.Logout)
	api.Get("/products", handlers.GetProducts)
	api.Get("/products/categories", handlers.GetProductCategories)
	api.Get("/coupons/available", handlers.GetAvailableCoupons)
	api.Get("/recommendations", middleware.OptionalAuth(), handlers.GetPersonalizedRecommendations)
	api.Get("/products/:id", handlers.GetProductByID)
	api.Get("/products/:id/recommendations", handlers.GetProductRecommendations)
	api.Get("/products/:id/reviews", middleware.OptionalAuth(), handlers.GetProductReviews)
	api.Get("/products/:id/reviews/summary", middleware.OptionalAuth(), handlers.GetProductReviewSummary)
	api.Get("/wishlist/shared/:token", handlers.GetSharedWishlist)

	// GenAI assistant & content generation
	api.Get("/ai/status", handlers.GetAIStatus)
	api.Post("/ai/chat", middleware.OptionalAuth(), handlers.ChatWithAI)
	api.Post("/ai/generate-description", requireSellerOrAdmin, handlers.GenerateProductDescription)

	// Notifications & real-time WebSocket stream
	api.Get("/notifications", requireAuth, handlers.GetNotifications)
	api.Patch("/notifications/:id/read", requireAuth, handlers.MarkNotificationRead)
	api.Post("/notifications/read-all", requireAuth, handlers.MarkAllNotificationsRead)
	api.Get("/ws/notifications", handlers.WSUpgradeGuard, requireAuth, websocket.New(handlers.HandleNotificationsWS))

	// Authenticated session, profile, addresses & role-scoped order list
	api.Get("/auth/me", requireAuth, handlers.Me)
	api.Patch("/auth/me", requireAuth, handlers.UpdateProfile)
	api.Post("/auth/change-password", requireAuth, passwordChangeLimiter, handlers.ChangePassword)
	api.Get("/addresses", requireAuth, handlers.GetAddresses)
	api.Post("/addresses", requireAuth, handlers.CreateAddress)
	api.Patch("/addresses/:id", requireAuth, handlers.UpdateAddress)
	api.Delete("/addresses/:id", requireAuth, handlers.DeleteAddress)
	api.Get("/orders", requireAuth, handlers.GetOrders)

	// Seller / Admin product, alert & coupon management
	api.Get("/seller/products", requireSellerOrAdmin, handlers.GetSellerProducts)
	api.Get("/seller/alerts", requireSellerOrAdmin, handlers.GetSellerAlerts)
	api.Patch("/seller/alerts/:id/read", requireSellerOrAdmin, handlers.MarkSellerAlertRead)
	api.Post("/seller/alerts/read-all", requireSellerOrAdmin, handlers.MarkAllSellerAlertsRead)
	api.Post("/products", requireSellerOrAdmin, handlers.CreateProduct)
	api.Put("/products/:id", requireSellerOrAdmin, handlers.ManageProduct)
	api.Delete("/products/:id", requireSellerOrAdmin, handlers.ManageProduct)

	api.Get("/coupons", requireSellerOrAdmin, handlers.GetCoupons)
	api.Post("/coupons", requireSellerOrAdmin, handlers.CreateCoupon)
	api.Post("/coupons/validate", requireBuyer, handlers.ValidateCoupon)
	api.Patch("/coupons/:id", requireSellerOrAdmin, handlers.UpdateCoupon)
	api.Delete("/coupons/:id", requireSellerOrAdmin, handlers.DeleteCoupon)

	// Buyer & review routes
	api.Get("/cart", requireBuyer, handlers.GetCart)
	api.Post("/cart", requireBuyer, handlers.AddToCart)
	api.Delete("/cart", requireBuyer, handlers.ClearCart)
	api.Patch("/cart/items/:id", requireBuyer, handlers.UpdateCartItem)
	api.Delete("/cart/items/:id", requireBuyer, handlers.RemoveCartItem)
	api.Post("/orders/checkout", requireBuyer, handlers.Checkout)
	api.Post("/products/:id/reviews", requireBuyer, handlers.CreateReview)
	api.Put("/products/:id/reviews/:reviewId", requireBuyer, handlers.UpdateReview)
	api.Delete("/products/:id/reviews/:reviewId", requireBuyerOrAdmin, handlers.DeleteReview)
	api.Post("/products/:id/reviews/:reviewId/reply", requireSellerOrAdmin, handlers.ReplyToReview)
	api.Post("/products/:id/reviews/:reviewId/helpful", requireAuth, handlers.ToggleReviewHelpful)
	api.Post("/orders/:id/dispute", requireBuyer, handlers.RaiseDispute)
	api.Get("/disputes", requireBuyerOrSeller, handlers.GetMyDisputes)
	api.Post("/disputes/:id/seller-response", requireSeller, handlers.SellerRespondDispute)
	api.Get("/wishlist", requireBuyer, handlers.GetWishlist)
	api.Post("/wishlist", requireBuyer, handlers.AddToWishlist)
	api.Post("/wishlist/share", requireBuyer, handlers.ShareWishlist)
	api.Delete("/wishlist/share", requireBuyer, handlers.RevokeWishlistShare)
	api.Delete("/wishlist/:productId", requireBuyer, handlers.RemoveFromWishlist)
	api.Post("/wishlist/:productId/move-to-cart", requireBuyer, handlers.MoveWishlistToCart)

	// Order tracking, fulfillment, cancellations & refunds
	api.Get("/orders/track/:id", requireOrderViewer, handlers.GetOrderTracking)
	api.Post("/orders/:id/claim", requireOpsOrAdmin, handlers.ClaimOrder)
	api.Patch("/orders/:id/status", requireOpsOrAdmin, handlers.UpdateOrderStatus)
	api.Post("/orders/:id/cancel", requireOrderCanceller, handlers.CancelOrder)
	api.Post("/orders/:id/refund", requireBuyer, handlers.RequestRefund)
	api.Get("/refunds", requireOrderViewer, handlers.GetRefunds)

	// Admin routes
	adminRoutes := api.Group("/admin", middleware.RequireRole(models.RoleAdmin))
	adminRoutes.Get("/users", handlers.GetAdminUsers)
	adminRoutes.Patch("/users/:id", handlers.UpdateAdminUser)
	adminRoutes.Delete("/users/:id", handlers.DeleteUser)
	adminRoutes.Get("/disputes", handlers.GetAllDisputes)
	adminRoutes.Patch("/disputes/:id", handlers.AdminResolveDispute)
	adminRoutes.Patch("/refunds/:id", handlers.AdminProcessRefund)

	// Analytics routes
	api.Get("/analytics/export", requireAnalyticsExporter, handlers.ExportAnalyticsCSV)
	api.Get("/analytics/seller", requireSellerOrAdmin, handlers.GetSellerAnalytics)
	api.Get("/analytics/", requireOpsOrAdmin, handlers.GetMarketplaceAnalytics)
}
