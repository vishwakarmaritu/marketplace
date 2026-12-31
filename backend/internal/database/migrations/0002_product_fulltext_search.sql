-- 0002_product_fulltext_search.sql
-- Adds a GIN full-text search index over product catalog fields so natural-language
-- multi-word and stemmed queries execute efficiently via websearch_to_tsquery.

CREATE INDEX IF NOT EXISTS idx_products_fts
    ON products
    USING GIN (
        to_tsvector(
            'english',
            coalesce(title, '') || ' ' ||
            coalesce(description, '') || ' ' ||
            coalesce(category, '') || ' ' ||
            coalesce(sku, '')
        )
    );
