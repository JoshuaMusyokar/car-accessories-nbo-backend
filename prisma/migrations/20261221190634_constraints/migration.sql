-- Integrity rules that schema.prisma cannot express (CHECK constraints, partial unique indexes).
-- NOTE: managed here, not in schema.prisma. If a future `prisma migrate dev`
-- proposes dropping any of these, remove those statements from its migration.

-- ─── Stock and quantities ─────────────────────────────────────────────────────
ALTER TABLE "Product"
  ADD CONSTRAINT "Product_stockQuantity_nonnegative" CHECK ("stockQuantity" >= 0),
  ADD CONSTRAINT "Product_lowStockThreshold_nonnegative" CHECK ("lowStockThreshold" IS NULL OR "lowStockThreshold" >= 0),
  ADD CONSTRAINT "Product_price_nonnegative" CHECK ("price" >= 0),
  ADD CONSTRAINT "Product_costPrice_nonnegative" CHECK ("costPrice" IS NULL OR "costPrice" >= 0),
  ADD CONSTRAINT "Product_discountPrice_below_price" CHECK ("discountPrice" IS NULL OR ("discountPrice" >= 0 AND "discountPrice" < "price")),
  ADD CONSTRAINT "Product_discount_window" CHECK ("discountStartsAt" IS NULL OR "discountEndsAt" IS NULL OR "discountStartsAt" < "discountEndsAt"),
  ADD CONSTRAINT "Product_counters_nonnegative" CHECK ("ratingCount" >= 0 AND "soldCount" >= 0 AND "viewCount" >= 0),
  ADD CONSTRAINT "Product_rating_range" CHECK ("ratingAverage" >= 0 AND "ratingAverage" <= 5);

ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_amounts_nonnegative" CHECK ("unitPrice" >= 0 AND "subtotal" >= 0);

-- ─── Money ────────────────────────────────────────────────────────────────────
ALTER TABLE "Order" ADD CONSTRAINT "Order_amounts_nonnegative"
  CHECK ("subtotal" >= 0 AND "discountTotal" >= 0 AND "deliveryFee" >= 0 AND "totalAmount" >= 0);
ALTER TABLE "Order" ADD CONSTRAINT "Order_paid_has_date"
  CHECK ("paymentStatus" = 'UNPAID' OR "paidAt" IS NOT NULL);

ALTER TABLE "Coupon"
  ADD CONSTRAINT "Coupon_value_nonnegative" CHECK ("value" >= 0),
  ADD CONSTRAINT "Coupon_percentage_max_100" CHECK ("type" <> 'PERCENTAGE' OR "value" <= 100),
  ADD CONSTRAINT "Coupon_usage_nonnegative" CHECK ("usedCount" >= 0 AND ("usageLimit" IS NULL OR "usageLimit" > 0) AND ("perCustomerLimit" IS NULL OR "perCustomerLimit" > 0)),
  ADD CONSTRAINT "Coupon_window" CHECK ("startsAt" IS NULL OR "endsAt" IS NULL OR "startsAt" < "endsAt");

ALTER TABLE "DeliveryZone" ADD CONSTRAINT "DeliveryZone_fee_nonnegative" CHECK ("fee" >= 0);
ALTER TABLE "DeliveryZone" ADD CONSTRAINT "DeliveryZone_days_range"
  CHECK ("estimatedDaysMin" >= 0 AND "estimatedDaysMax" >= "estimatedDaysMin");

-- ─── Reviews and fitment ──────────────────────────────────────────────────────
ALTER TABLE "Review" ADD CONSTRAINT "Review_rating_range" CHECK ("rating" BETWEEN 1 AND 5);
ALTER TABLE "ProductFitment" ADD CONSTRAINT "ProductFitment_years"
  CHECK ("yearFrom" IS NULL OR "yearTo" IS NULL OR "yearFrom" <= "yearTo");

-- ─── One-of rules ─────────────────────────────────────────────────────────────
-- At most one primary image per product.
CREATE UNIQUE INDEX "ProductImage_one_primary_per_product" ON "ProductImage" ("productId") WHERE "isPrimary";
-- At most one default address per customer.
CREATE UNIQUE INDEX "Address_one_default_per_user" ON "Address" ("userId") WHERE "isDefault";
-- A cart belongs to a customer or a guest token, never neither.
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_has_owner" CHECK ("userId" IS NOT NULL OR "guestToken" IS NOT NULL);
-- The settings table is a singleton.
ALTER TABLE "StoreSetting" ADD CONSTRAINT "StoreSetting_singleton" CHECK ("id" = 'default');
