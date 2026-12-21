# Car Accessories NBO — Backend Architecture

E-commerce API for **Car Accessories NBO** (Lois Plaza, Latema Road, Nairobi). Customers browse premium car
accessories, add them to a cart, check out and pay; staff run the shop from an admin dashboard.

Consumers:

| Client                                  | Repo                             | Uses                                                                   |
| --------------------------------------- | -------------------------------- | ---------------------------------------------------------------------- |
| Storefront (Next.js, mobile-first, SEO) | `car-accessories-nbo-storefront` | public catalogue, `/auth`, `/account`, `/cart`, `/checkout`, `/orders` |
| Admin dashboard (React + Vite)          | `car-accessories-nbo-admin`      | `/admin/*`, `/reports/*`                                               |

---

## 1. Technology stack

The same stack as our other client backends (`sams-backend`, `spa-supplies-backend`), so deployment scripts,
patterns and fixes carry across projects.

| Concern    | Choice                                                                                                                             | Why                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Runtime    | Node.js 22 LTS                                                                                                                     | Long-term support; native `fetch`, `--env-file`, `process.loadEnvFile`                              |
| Language   | TypeScript (strict, `noUncheckedIndexedAccess`)                                                                                    | Money and stock code must not have `undefined` surprises                                            |
| Framework  | Express 5                                                                                                                          | Mature, small, async errors forwarded natively                                                      |
| Database   | PostgreSQL 16                                                                                                                      | Transactions and row locks for stock, `CHECK` constraints, `pg_trgm` search, solid reporting SQL    |
| ORM        | Prisma 7 (`prisma-client` generator + `@prisma/adapter-pg`)                                                                        | Typed queries, reviewed SQL migrations, raw SQL where needed                                        |
| Validation | Zod 4                                                                                                                              | One schema validates the request **and** documents it                                               |
| API docs   | OpenAPI 3 generated from the route Zod schemas (`@asteasolutions/zod-to-openapi`), Swagger UI at `/api/docs`                       | Docs cannot drift from the code                                                                     |
| Auth       | JWT access token (15 min, in memory on the client) + rotating refresh token (httpOnly cookie, stored hashed in DB), bcrypt cost 12 | Revocable sessions (logout, password reset, "log out everywhere") without a token in `localStorage` |
| Uploads    | Multer (memory) + Sharp → WebP in 3 widths                                                                                         | Small images for phones; validated by magic bytes                                                   |
| Email      | Nodemailer (SMTP); logged instead of sent in development                                                                           | Verification, password reset, order emails                                                          |
| Logging    | Pino + pino-http, `x-request-id` on every line, secrets redacted                                                                   |                                                                                                     |
| Security   | helmet, CORS allowlist, express-rate-limit, hpp, body limit 1 MB                                                                   |                                                                                                     |
| Tests      | Vitest + Supertest against a real Postgres test database                                                                           | Stock and money logic needs real transactions, not mocks                                            |
| Deploy     | Docker + Docker Compose (API + Postgres) behind Caddy on the shared server; GitHub Actions CI                                      | Same as the other projects                                                                          |

New dependencies are added only in the phase that needs them (e.g. `jsonwebtoken`/`bcryptjs` in Phase 3,
`multer`/`sharp` in Phase 4).

---

## 2. Architecture

### Layers (every module)

```
modules/products/
├── products.routes.ts      # paths + Zod schemas (validation and OpenAPI in one place) + guards
├── products.controller.ts  # HTTP only: read req, call service, send response
├── products.service.ts     # business rules + Prisma; no req/res
├── products.schema.ts      # Zod request schemas and inferred types
├── products.mapper.ts      # DB entity → API DTO (public card / public detail / admin shapes)
└── products.test.ts
```

Rules:

- Controllers never touch Prisma. Services never touch `req`/`res`.
- Mappers decide what leaves the server. Public DTOs never include cost, internal notes, audit data or other
  customers' data.
- Any write that touches more than one row (order + items + stock + coupon, payment + order status) runs in one
  `prisma.$transaction`.
- Services accept an optional `Db` (client or transaction) so they compose inside a caller's transaction.

### Modules

| Module               | Responsibility                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `auth`               | register, login (email **or** phone), refresh, logout, verify email, forgot/reset password, change password              |
| `users`              | admin: staff accounts and roles (Super Admin only), activate/deactivate                                                  |
| `customers`          | customer profile and addresses (self); admin customer list and order history                                             |
| `catalog/categories` | category tree (parent/child), public + admin CRUD                                                                        |
| `catalog/brands`     | product brands (e.g. Baseus, 3M), public + admin CRUD                                                                    |
| `catalog/vehicles`   | vehicle makes/models for "fits your car" accessories (fitment filter)                                                    |
| `products`           | product CRUD, pricing/discounts, search/filter/sort, related products, featured, best sellers                            |
| `product-images`     | upload, reorder, primary, alt text, delete                                                                               |
| `inventory`          | stock adjustments with a ledger (`InventoryTransaction`), low-stock alerts                                               |
| `cart`               | guest and customer carts, merge on login, live pricing and availability                                                  |
| `wishlist`           | customer wishlist                                                                                                        |
| `coupons`            | coupon CRUD, validation, redemption tracking                                                                             |
| `checkout`           | quote (totals preview) and place order                                                                                   |
| `orders`             | lifecycle, status history, customer tracking and cancellation, admin management                                          |
| `payments`           | M-Pesa (manual confirmation code, verified by staff), Cash on Delivery, refunds; provider interface for later automation |
| `delivery`           | delivery zones and fees, pickup option, delivery records and tracking                                                    |
| `reviews`            | ratings and reviews with moderation, rating aggregates on products                                                       |
| `notifications`      | in-app notifications (staff and customers) + email                                                                       |
| `audit`              | audit log of every administrative write                                                                                  |
| `settings`           | store settings singleton (contacts, payment instructions, delivery and order rules) + homepage banners                   |
| `reports`            | dashboard stats, sales/revenue, best sellers, low stock, monthly statistics                                              |
| `system`             | API info, health                                                                                                         |

### Route map (`/api/v1`)

| Prefix                                                                                                               | Who                               | Examples                                                                                             |
| -------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `/auth`                                                                                                              | anyone                            | `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/forgot-password`                       |
| `/products`, `/categories`, `/brands`, `/vehicles`, `/reviews` (GET), `/delivery/zones`, `/settings/public`, `/home` | public, cacheable                 | catalogue reads                                                                                      |
| `/cart`, `/checkout`                                                                                                 | guest (cart token) or customer    | cart and order placement                                                                             |
| `/account`, `/orders`, `/wishlist`, `/reviews` (POST), `/payments` (submit M-Pesa code)                              | signed-in customer, own data only |                                                                                                      |
| `/admin/*`                                                                                                           | staff, by role                    | products, inventory, orders, payments, customers, coupons, delivery, reviews, settings, users, audit |
| `/reports/*`                                                                                                         | Super Admin, Admin                | dashboard, revenue, best sellers                                                                     |

Health: `GET /health` (DB ping). Docs: `GET /api/docs` (admin login required in production).

### Conventions

- Envelope: `{ "success": true, "data": …, "meta"?: { page, limit, total, totalPages } }` and
  `{ "success": false, "error": { code, message, details?: [{ path, message }] } }`.
- Error codes: `VALIDATION_ERROR` 400, `UNAUTHORIZED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409
  (also "out of stock", "coupon used up"), `PAYLOAD_TOO_LARGE` 413, `RATE_LIMITED` 429, `INTERNAL_ERROR` 500.
- JSON camelCase; IDs are cuid strings; products and categories are addressed by `slug` publicly.
- Pagination `?page=1&limit=24` (max 100). Sorting `?sort=newest|price_asc|price_desc|name_asc|popular|rating`.
- Dates ISO 8601 UTC; reports group days in `Africa/Nairobi`.
- Money: KES, 2 decimals, returned as numbers; the frontend formats `KSh 4,999`.
- `PATCH` for partial updates, `PUT` only for singletons (settings).
- Public GETs: `Cache-Control: public, max-age=60, stale-while-revalidate=300`; everything else `no-store`.

### Roles and permissions

| Area                                    | Super Admin |      Admin      | Inventory Manager | Order Manager |  Customer  |
| --------------------------------------- | :---------: | :-------------: | :---------------: | :-----------: | :--------: |
| Staff users & roles                     |     ✅      |        —        |         —         |       —       |     —      |
| Store settings, delivery zones, coupons |     ✅      |       ✅        |         —         |       —       |     —      |
| Products, categories, brands, images    |     ✅      |       ✅        |        ✅         |     read      |     —      |
| Stock adjustments                       |     ✅      |       ✅        |        ✅         |       —       |     —      |
| Orders, deliveries                      |     ✅      |       ✅        |       read        |      ✅       |  own only  |
| Payment verification, refunds           |     ✅      |       ✅        |         —         |      ✅       | submit own |
| Customers                               |     ✅      |       ✅        |         —         |     read      |    self    |
| Review moderation                       |     ✅      |       ✅        |        ✅         |       —       | write own  |
| Reports, audit log                      |     ✅      | ✅ (audit read) |   stock reports   | order reports |     —      |

Enforced in middleware (`requireRole`) **and** in services for ownership (a customer's order query always filters by
their own `userId`; a wrong ID answers 404, never 403, so IDs cannot be probed).

### Mobile-first decisions (the storefront is used mostly on phones)

- **Lean list payloads**: product cards return only what a card shows (name, slug, price, discount, rating,
  badge, stock state, one thumbnail). Details come from the product endpoint.
- **Responsive images**: every upload is stored as WebP at 400, 800 and 1600 px wide; the API returns all three
  URLs so the storefront can use `srcset`. A phone never downloads the 1600 px image.
- **Grid-friendly pagination**: default page size 24 (fills 2-, 3- and 4-column grids).
- **Flaky networks**: checkout accepts an `Idempotency-Key`, so a retried "Place order" on a dropped 3G
  connection returns the same order instead of creating two.
- **Shared mobile IPs**: Safaricom/Airtel put many phones behind one IP, so per-IP limits are generous globally and
  strict only on login, registration, password reset and checkout.
- **Phone-first identity**: customers can log in with their phone number; numbers are normalised to `2547XXXXXXXX`
  / `2541XXXXXXXX` whether typed as `07…`, `+254 7…` or `7…`.
- **Cacheable catalogue**: public GETs are cacheable so repeat visits and back-navigation are instant.

---

## 3. Database schema (Phase 2)

PostgreSQL, Prisma models, migrations reviewed as SQL. Money columns are `Decimal(12,2)`; arithmetic is done in
integer cents in `utils/money.ts` so totals never drift. Timestamps are `timestamptz`.

### Identity

**User** — `id`, `fullName`, `email` (unique, lower-case), `phone` (unique, normalised, nullable), `passwordHash`,
`role` (`SUPER_ADMIN | ADMIN | INVENTORY_MANAGER | ORDER_MANAGER | CUSTOMER`), `status`
(`ACTIVE | SUSPENDED | DISABLED`), `emailVerifiedAt`, `phoneVerifiedAt`, `lastLoginAt`, `createdAt`, `updatedAt`.
Customers and staff share one table; the role decides what they can reach.

**Session** — `id`, `userId`, `tokenHash` (unique, SHA-256 of the refresh token), `familyId` (rotation chain:
reusing an old token revokes the family), `userAgent`, `ip`, `expiresAt`, `revokedAt`, `createdAt`.

**AuthToken** — `id`, `userId`, `type` (`EMAIL_VERIFICATION | PASSWORD_RESET`), `tokenHash` (unique), `expiresAt`,
`usedAt`, `createdAt`. Single-use, short-lived, stored hashed.

**Address** — `id`, `userId`, `label` ("Home", "Office"), `recipientName`, `phone`, `county`, `town`,
`area` (estate/neighbourhood), `street` (street/building/house no.), `landmark`, `notes`, `deliveryZoneId?`,
`isDefault`, timestamps.

### Catalogue

**Category** — `id`, `name`, `slug` (unique), `description`, `imageUrl`, `parentId?` (self-relation, tree),
`status` (`ACTIVE | INACTIVE`), `isFeatured`, `sortOrder`, timestamps. Index on `(parentId, sortOrder)`.

**Brand** — `id`, `name` (unique), `slug` (unique), `logoUrl`, `description`, `status`, timestamps.

**VehicleMake / VehicleModel** — make: `name`, `slug`; model: `makeId`, `name`, `slug` (unique per make).
**ProductFitment** — `productId`, `makeId`, `modelId?` (null = all models of the make), `yearFrom?`, `yearTo?`.
Products with `isUniversal = true` match every vehicle filter.

**Product** — `id`, `name`, `slug` (unique), `sku` (unique), `shortDescription`, `description`,
`price`, `discountPrice?` (must be < `price`), `discountStartsAt?`, `discountEndsAt?`, `costPrice?` (admin only,
for margin reports), `categoryId`, `brandId?`, `stockQuantity` (≥ 0, `CHECK`), `lowStockThreshold`,
`status` (`DRAFT | ACTIVE | INACTIVE | ARCHIVED`), `isFeatured`, `isBestSeller`, `badge?` ("Hot Deal", "Top Rated"),
`isUniversal`, `specs` (JSON key/value: material, colour, size…), `weightGrams?`, `ratingAverage`, `ratingCount`,
`soldCount`, `viewCount`, `metaTitle?`, `metaDescription?`, `publishedAt?`, timestamps.
Indexes: `(status, categoryId)`, `(status, brandId)`, `(status, isFeatured)`, `price`, `createdAt`;
`pg_trgm` GIN on `name` and `sku` for fast search.
"Main image" is the `ProductImage` with `isPrimary = true` (no duplicate column to keep in sync).

**ProductImage** — `id`, `productId`, `url`, `mediumUrl`, `thumbUrl`, `alt`, `isPrimary`, `sortOrder`, `createdAt`.
A partial unique index allows one primary image per product.

### Shopping

**Cart** — `id`, `userId?` (unique), `guestToken?` (unique, for signed-out visitors), `couponId?`, `expiresAt`,
timestamps. A guest cart merges into the customer's cart at login.

**CartItem** — `id`, `cartId`, `productId`, `quantity` (> 0), timestamps; unique `(cartId, productId)`. Prices are
**not** stored in the cart: they are read live so a price change or expired discount is always reflected.

**WishlistItem** — `id`, `userId`, `productId`, `createdAt`; unique `(userId, productId)`.

**Coupon** — `id`, `code` (unique, upper-case), `description`, `type` (`PERCENTAGE | FIXED_AMOUNT | FREE_DELIVERY`),
`value`, `minSubtotal?`, `maxDiscount?`, `startsAt?`, `endsAt?`, `usageLimit?`, `perCustomerLimit?`, `usedCount`,
`isActive`, timestamps.

**CouponRedemption** — `id`, `couponId`, `orderId` (unique), `userId?`, `amount`, `createdAt`.

### Orders, payments, delivery

**Order** — `id`, `orderNumber` (unique, e.g. `CAN-2612-00042`), `userId?` (null for guest checkout),
`customerName`, `customerEmail`, `customerPhone` (snapshots), `subtotal`, `discountTotal`, `deliveryFee`,
`totalAmount`, `couponCode?`, `status` (`PENDING | CONFIRMED | PROCESSING | READY_FOR_DISPATCH | SHIPPED |
DELIVERED | CANCELLED | REFUNDED`), `paymentStatus` (`UNPAID | PENDING_VERIFICATION | PAID | PARTIALLY_REFUNDED |
REFUNDED`), `paymentMethod` (`MPESA | CASH_ON_DELIVERY`), `deliveryMethod` (`DELIVERY | PICKUP`),
`deliveryAddress` (JSON snapshot: recipient, phone, county, town, area, street, landmark), `customerNotes?`,
`adminNotes?` (admin only), `idempotencyKey?` (unique), `stockReleasedAt?` (guards returning stock exactly once),
`placedAt`, `cancelledAt?`, `deliveredAt?`, timestamps. Indexes: `(userId, createdAt)`, `(status, createdAt)`,
`(paymentStatus)`.

**OrderItem** — `id`, `orderId`, `productId?` (`SET NULL` if a product is ever hard-deleted), snapshots
`productName`, `sku`, `imageUrl`, `unitPrice`, `quantity`, `subtotal`.

**OrderStatusHistory** — `id`, `orderId`, `fromStatus?`, `toStatus`, `note?`, `changedById?`, `createdAt`.

**Payment** — `id`, `orderId`, `method` (`MPESA | CASH_ON_DELIVERY`), `provider` (`MANUAL`, room for `DARAJA`
later), `transactionReference?` (M-Pesa confirmation code; **unique**, so one code can never pay two orders),
`amount`, `status` (`PENDING | VERIFIED | FAILED | REFUNDED`), `payerPhone?`, `rawPayload?` (JSON, for provider
callbacks), `verifiedById?`, `verifiedAt?`, `failureReason?`, `paidAt?`, timestamps.

**DeliveryZone** — `id`, `name` ("Nairobi CBD", "Westlands", "Upcountry – G4S"), `county`, `towns` (text[]),
`fee`, `freeDeliveryThreshold?`, `estimatedDaysMin`, `estimatedDaysMax`, `isActive`, `sortOrder`.

**Delivery** — `id`, `orderId` (unique), `zoneId?`, `method`, `status` (`PENDING | SCHEDULED | DISPATCHED |
IN_TRANSIT | DELIVERED | FAILED | RETURNED`), `courierName?` (rider, G4S, Wells Fargo, matatu parcel),
`riderName?`, `riderPhone?`, `trackingReference?`, `estimatedDeliveryDate?`, `dispatchedAt?`, `deliveredAt?`,
`notes?`, timestamps.

### Engagement and operations

**Review** — `id`, `productId`, `userId`, `orderId?`, `rating` (1–5, `CHECK`), `title?`, `comment?`,
`status` (`PENDING | APPROVED | REJECTED`), `isVerifiedPurchase`, `adminReply?`, timestamps; unique
`(productId, userId)`. Approving/rejecting recalculates `Product.ratingAverage/ratingCount`.

**InventoryTransaction** — `id`, `productId`, `type` (`RESTOCK | SALE | ORDER_CANCELLED | RETURN | ADJUSTMENT |
DAMAGE`), `quantityChange` (+/−), `quantityAfter`, `orderId?`, `reason?`, `createdById?`, `createdAt`.
Every stock change writes one row, so stock is always explainable.

**Notification** — `id`, `userId`, `type` (`NEW_ORDER | ORDER_STATUS | PAYMENT_SUBMITTED | PAYMENT_VERIFIED |
LOW_STOCK | NEW_REVIEW | SYSTEM`), `title`, `body`, `link?`, `data?` (JSON), `readAt?`, `createdAt`;
index `(userId, readAt)`.

**AuditLog** — `id`, `actorId?`, `action` ("product.update", "order.status", "payment.verify"), `entityType`,
`entityId`, `changes` (JSON before/after, secrets never included), `ip`, `userAgent`, `createdAt`;
index `(entityType, entityId)`, `createdAt`.

**StoreSetting** (singleton) — store name, tagline, logo, phone(s), WhatsApp, email, order alert email, address,
map link, opening hours (JSON), socials, `currency` (KES), `mpesaPaybill?`/`mpesaTill?`/`mpesaAccountName?` and
payment instructions (public **display** info only, never API credentials), `codEnabled`, `allowGuestCheckout`,
`pickupEnabled` + pickup address, `freeDeliveryThreshold?`, `defaultLowStockThreshold`, `orderCancellationWindow`
(statuses a customer may cancel in), default meta title/description, `updatedAt`.

**Banner** — homepage hero/promo slots: `title`, `subtitle`, `imageUrl`(s), `ctaLabel`, `ctaLink`, `placement`
(`HERO | PROMO`), `isActive`, `sortOrder`, `startsAt?`, `endsAt?`.

**Sequence** — `name`, `value`: atomic counters for order numbers (no gaps from races).

### Key integrity rules

- Stock never goes negative: order placement decrements with
  `UPDATE "Product" SET "stockQuantity" = "stockQuantity" - $q WHERE id = $id AND "stockQuantity" >= $q`
  inside the order transaction; zero rows updated → `409 CONFLICT` naming the product. A `CHECK (stockQuantity >= 0)`
  backs it up.
- Cancelling or refunding returns stock **once** (guarded by `stockReleasedAt`), with ledger rows.
- An order is `PAID` only when verified payments cover the total. A customer-submitted M-Pesa code is
  `PENDING` until staff verify it against the M-Pesa statement. Cash on Delivery becomes `VERIFIED` only when staff
  record the cash on delivery.
- Coupon limits are checked and `usedCount` incremented atomically in the order transaction.
- Order items and addresses are snapshots: later product or address edits never change past orders.
- Reports use `Order`/`OrderItem`/`Payment` rows only (verified payments for revenue), never cached counters.

---

## 4. Folder structure

```
car-accessories-nbo-backend/
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed.ts                      # (Phase 2) super admin, categories, brands, makes, zones, settings, sample products
├── prisma.config.ts
├── src/
│   ├── app.ts                       # express app: middleware, routes, docs, error handler (no listen)
│   ├── server.ts                    # listen + graceful shutdown
│   ├── config/   env.ts, constants.ts
│   ├── lib/      prisma.ts, logger.ts, openapi.ts, api-router.ts, mailer.ts, storage.ts, audit.ts
│   ├── middleware/ auth.ts, validate.ts, error-handler.ts, not-found.ts, rate-limit.ts, cache.ts, upload.ts
│   ├── utils/    api-error.ts, async-handler.ts, response.ts, pagination.ts, slug.ts, zod.ts,
│   │             money.ts, phone.ts, pricing.ts, sequence.ts, file-type.ts
│   ├── modules/  system, auth, users, customers, categories, brands, vehicles, products, product-images,
│   │             inventory, cart, wishlist, coupons, checkout, orders, payments, delivery, reviews,
│   │             notifications, audit, settings, reports
│   ├── routes/index.ts              # mounts every module router under /api/v1
│   └── generated/prisma/            # Prisma client (generated, gitignored)
├── tests/                           # setup, helpers (db reset, factories, auth), cross-module flows
├── docs/ARCHITECTURE.md
├── .github/workflows/ci.yml
├── Dockerfile, docker-compose.yml, .env.example
└── package.json
```

---

## 5. Roadmap and status

`[x]` done · `[ ]` outstanding

### Phase 1 — Project structure and database configuration ✅

- [x] TypeScript strict, ESLint, Prettier, Vitest configs
- [x] Zod-validated environment, fail fast on boot
- [x] Prisma 7 + PostgreSQL connection (driver adapter), dev and test databases
- [x] Pino logging with request IDs and secret redaction
- [x] Error envelope + mapping (Zod, Prisma P2002/P2025/P2003, malformed JSON, oversized body)
- [x] Validation middleware and `createApiRouter` (Zod → validation + OpenAPI)
- [x] helmet, CORS allowlist, hpp, body limit, per-IP rate limit (storefront server exempt with shared key)
- [x] `/health` with DB ping, `GET /api/v1`, Swagger UI at `/api/docs` (off in production until Phase 3)
- [x] Graceful shutdown
- [x] Dockerfile, docker-compose (API + Postgres), GitHub Actions CI
- [x] Tests: envelope, errors, validation, rate limiting, CORS, request ID, health, docs, utilities

### Phase 2 — Database models and migrations

- [ ] Full Prisma schema (section 3), initial migration, `pg_trgm` + partial unique + `CHECK` SQL migration
- [ ] `money`, `sequence` utilities; seed (super admin, categories, brands, makes/models, delivery zones, settings,
      sample products with images); schema documentation

### Phase 3 — Authentication and authorization

- [ ] Register, login (email/phone), refresh rotation with reuse detection, logout, logout everywhere
- [ ] Email verification, forgot/reset password, change password; mailer
- [ ] `requireAuth`, `requireRole`, ownership checks; staff user management; audit log helper
- [ ] Docs protected by admin login in production

### Phase 4 — Categories, brands and product management

- [ ] Category tree, brands, vehicle makes/models and fitment
- [ ] Product CRUD, discounts, featured/best seller, archive vs delete, search/filter/sort/pagination, related
- [ ] Image uploads (magic-byte validation, WebP 400/800/1600), inventory adjustments + ledger, low-stock alerts

### Phase 5 — Shopping cart and wishlist

- [ ] Guest + customer carts, merge on login, live pricing/availability, coupon preview; wishlist

### Phase 6 — Checkout and order management

- [ ] Checkout quote + place order (atomic stock, coupon, delivery fee, idempotency key)
- [ ] Order lifecycle with allowed transitions, status history, customer tracking/cancellation, admin management

### Phase 7 — Payments

- [ ] M-Pesa manual confirmation (customer submits code → staff verify/reject), Cash on Delivery, refunds
- [ ] Duplicate-reference protection, never "paid" without verification; provider interface for later automation

### Phase 8 — Delivery management

- [ ] Delivery zones and fees (admin-configurable), pickup, delivery records, rider/courier, status tracking

### Phase 9 — Administration and analytics

- [ ] Dashboard stats, revenue reports, best sellers, low stock, recent orders, monthly sales, customers
- [ ] Reviews moderation, notifications, settings and banners

### Phase 10 — Testing, security and API documentation

- [ ] Coverage of failure paths across modules, security review, OpenAPI polish, deploy job and DEPLOY.md
