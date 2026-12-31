-- 0001_constraints_and_money.sql
-- Upgrades legacy float money columns to NUMERIC(10,2), enforces CHECK constraints
-- (using NOT VALID so existing rows cannot block upgrades while all new writes are guarded),
-- and ensures partial unique indexes required for concurrency safety.

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'orders' AND column_name = 'subtotal'
          AND data_type IN ('double precision', 'real')
    ) THEN
        ALTER TABLE orders ALTER COLUMN subtotal TYPE NUMERIC(10,2) USING ROUND(subtotal::numeric, 2);
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'orders' AND column_name = 'discount_amount'
          AND data_type IN ('double precision', 'real')
    ) THEN
        ALTER TABLE orders ALTER COLUMN discount_amount TYPE NUMERIC(10,2) USING ROUND(discount_amount::numeric, 2);
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'orders' AND column_name = 'total_amount'
          AND data_type IN ('double precision', 'real')
    ) THEN
        ALTER TABLE orders ALTER COLUMN total_amount TYPE NUMERIC(10,2) USING ROUND(total_amount::numeric, 2);
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'order_items' AND column_name = 'price'
          AND data_type IN ('double precision', 'real')
    ) THEN
        ALTER TABLE order_items ALTER COLUMN price TYPE NUMERIC(10,2) USING ROUND(price::numeric, 2);
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_price_positive') THEN
        ALTER TABLE products ADD CONSTRAINT chk_products_price_positive CHECK (price > 0) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_stock_nonneg') THEN
        ALTER TABLE products ADD CONSTRAINT chk_products_stock_nonneg CHECK (stock >= 0) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_threshold_nonneg') THEN
        ALTER TABLE products ADD CONSTRAINT chk_products_threshold_nonneg CHECK (low_stock_threshold >= 0) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_reviews_rating_range') THEN
        ALTER TABLE reviews ADD CONSTRAINT chk_reviews_rating_range CHECK (rating >= 1 AND rating <= 5) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_order_items_qty_positive') THEN
        ALTER TABLE order_items ADD CONSTRAINT chk_order_items_qty_positive CHECK (quantity > 0) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_total_nonneg') THEN
        ALTER TABLE orders ADD CONSTRAINT chk_orders_total_nonneg CHECK (total_amount >= 0) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_status_valid') THEN
        ALTER TABLE orders ADD CONSTRAINT chk_orders_status_valid
            CHECK (status IN ('Placed', 'Packed', 'Shipped', 'Delivered', 'Cancelled', 'Refunded', 'Failed')) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_disputes_status_valid') THEN
        ALTER TABLE disputes ADD CONSTRAINT chk_disputes_status_valid
            CHECK (status IN ('Open', 'Under Review', 'Resolved', 'Rejected')) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_refunds_status_valid') THEN
        ALTER TABLE refund_requests ADD CONSTRAINT chk_refunds_status_valid
            CHECK (status IN ('Requested', 'Approved', 'Processed', 'Rejected')) NOT VALID;
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_seller_alerts_active_product
    ON seller_alerts (product_id)
    WHERE resolved_at IS NULL AND deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_disputes_active_order_buyer
    ON disputes (order_id, buyer_id)
    WHERE status IN ('Open', 'Under Review') AND deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_buyer_idempotency
    ON orders (buyer_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND idempotency_key <> '' AND deleted_at IS NULL;
