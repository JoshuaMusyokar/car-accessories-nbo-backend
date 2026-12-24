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
- Any write that touches more than one row (order + items + stock + coupon, order status + history) runs in one
  `prisma.$transaction`.
- Services accept an optional `Db` (client or transaction) so they compose inside a caller's transaction.

### Modules

| Module               | Responsibility                                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------- |
| `auth`               | register, login (email **or** phone), refresh, logout, verify email, forgot/reset password, change password |
| `users`              | admin: staff accounts and roles (Super Admin only), activate/deactivate                                     |
| `addresses`          | the customer's delivery address book (`/account/addresses`), zone matched from county and town              |
| `customers`          | admin customer list, details, order history, suspend/reactivate                                             |
| `catalog/categories` | category tree (parent/child), public + admin CRUD                                                           |
| `catalog/brands`     | product brands (e.g. Baseus, 3M), public + admin CRUD                                                       |
| `catalog/vehicles`   | vehicle makes/models for "fits your car" accessories (fitment filter)                                       |
| `products`           | product CRUD, pricing/discounts, search/filter/sort, related products, featured, best sellers               |
| `product-images`     | upload, reorder, primary, alt text, delete                                                                  |
| `inventory`          | stock adjustments with a ledger (`InventoryTransaction`), low-stock alerts                                  |
| `cart`               | guest and customer carts, merge on login, live pricing and availability                                     |
| `wishlist`           | customer wishlist                                                                                           |
| `coupons`            | coupon CRUD, validation, redemption tracking                                                                |
| `checkout`           | quote (totals preview) and place order                                                                      |
| `orders`             | lifecycle, status history, customer tracking and cancellation, admin management                             |
| `delivery`           | delivery zones and fees, pickup option, delivery records and tracking                                       |
| `reviews`            | ratings and reviews with moderation, rating aggregates on products                                          |
| `notifications`      | in-app notifications (staff and customers) + email                                                          |
| `audit`              | audit log viewer (`/admin/audit-logs`); every administrative write is logged via `lib/audit.ts`             |
| `settings`           | store settings singleton (contacts, payment instructions, delivery and order rules)                         |
| `banners` / `home`   | homepage banners and the one-call `GET /home` payload                                                       |
| `reports`            | dashboard stats, sales/revenue, best sellers, low stock, monthly statistics                                 |
| `system`             | API info, health                                                                                            |

### Route map (`/api/v1`)

| Prefix                                                                                                               | Who                               | Examples                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `/auth`                                                                                                              | anyone                            | `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/forgot-password`                                  |
| `/products`, `/categories`, `/brands`, `/vehicles`, `/reviews` (GET), `/delivery/zones`, `/settings/public`, `/home` | public, cacheable                 | catalogue reads                                                                                                 |
| `/cart`, `/checkout`                                                                                                 | guest (cart token) or customer    | cart and order placement                                                                                        |
| `/account`, `/orders`, `/wishlist`, `/reviews` (POST)                                                                | signed-in customer, own data only |                                                                                                                 |
| `/admin/auth`                                                                                                        | staff                             | admin sign-in, refresh, sign-out (separate cookie)                                                              |
| `/admin/*`                                                                                                           | staff, by role                    | products, inventory, orders (incl. marking paid), customers, coupons, delivery, reviews, settings, users, audit |
| `/reports/*`                                                                                                         | staff, by role                    | dashboard, sales, best sellers, monthly, stock, customers                                                       |

Health: `GET /health` (DB ping). Docs: `GET /api/docs` (admin login required in production).

### Conventions

- Envelope: `{ "success": true, "data": …, "meta"?: { page, limit, total, totalPages } }` and
  `{ "success": false, "error": { code, message, details?: [{ path, message }] } }`.
- Error codes: `VALIDATION_ERROR` 400, `UNAUTHORIZED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409
  (also "out of stock", "coupon used up"), `PAYLOAD_TOO_LARGE` 413, `RATE_LIMITED` 429, `INTERNAL_ERROR` 500.
- JSON camelCase; IDs are cuid strings; products and categories are addressed by `slug` publicly.
- Pagination `?page=1&limit=24` (max 100). Sorting `?sort=relevance|newest|price_asc|price_desc|popular|rating|name_asc`
  (admin also `updated`, `stock_asc`, `stock_desc`).
- Dates ISO 8601 UTC; reports group days in `Africa/Nairobi`.
- Money: KES, 2 decimals, returned as numbers; the frontend formats `KSh 4,999`.
- `PATCH` for partial updates, `PUT` only for singletons (settings).
- Public GETs: `Cache-Control: public, max-age=60, stale-while-revalidate=300`; everything else `no-store`.

### Roles and permissions

| Area                                    | Super Admin |      Admin      | Inventory Manager | Order Manager | Customer  |
| --------------------------------------- | :---------: | :-------------: | :---------------: | :-----------: | :-------: |
| Staff users & roles                     |     ✅      |        —        |         —         |       —       |     —     |
| Store settings, delivery zones, coupons |     ✅      |       ✅        |         —         |       —       |     —     |
| Products, categories, brands, images    |     ✅      |       ✅        |        ✅         |     read      |     —     |
| Stock adjustments                       |     ✅      |       ✅        |        ✅         |       —       |     —     |
| Orders, deliveries                      |     ✅      |       ✅        |       read        |      ✅       | own only  |
| Mark orders paid / refunded             |     ✅      |       ✅        |         —         |      ✅       |     —     |
| Customers                               |     ✅      |       ✅        |         —         |     read      |   self    |
| Review moderation                       |     ✅      |       ✅        |        ✅         |       —       | write own |
| Reports, audit log                      |     ✅      | ✅ (audit read) |   stock reports   | order reports |     —     |

Role groups live in `src/config/roles.ts` (`ROLES.superAdmin`, `management`, `catalog`, `orders`, `staff`) and are
enforced by `requireStaff(ROLES.x)` on each admin router. Ownership is enforced in services (a customer's order query
always filters by their own `userId`; a wrong ID answers 404, never 403, so IDs cannot be probed).

### Authentication

|                          | Storefront (customers)               | Admin dashboard (staff)                          |
| ------------------------ | ------------------------------------ | ------------------------------------------------ |
| Sign in                  | `POST /auth/login`                   | `POST /admin/auth/login` (staff roles only)      |
| Refresh / sign out       | `POST /auth/refresh`, `/auth/logout` | `POST /admin/auth/refresh`, `/admin/auth/logout` |
| Refresh cookie           | `can_rt`, path `/api/v1/auth`        | `can_admin_rt`, path `/api/v1/admin/auth`        |
| Token audience           | `storefront`                         | `admin`                                          |
| Session length (sliding) | `CUSTOMER_SESSION_TTL` (30 days)     | `STAFF_SESSION_TTL` (7 days)                     |

- **Access token**: JWT (HS256, 15 minutes) with `sub`, `role`, `sid` (session id) and the app audience. The client
  keeps it in memory and sends `Authorization: Bearer …`. Admin routes accept only `admin`-audience tokens, so a token
  stolen from the storefront is useless against the admin API.
- **Refresh token**: 256-bit random value in an httpOnly cookie, stored only as a SHA-256 hash in `Session`, bound to
  its app (`Session.client`). Each refresh rotates it. A token reused within 10 seconds (two tabs) gets a fresh session;
  reused later, it is treated as stolen and the whole session family is revoked.
- **Staff checks are live**: `requireStaff` re-reads the session and account on every admin request, so signing out,
  suspending an account or changing a role takes effect immediately, not when the token expires.
- **Sign-in** accepts an email or a phone number in any common Kenyan format. Unknown accounts and wrong passwords get
  the same answer and timing. Limits: 10 attempts per 15 minutes per IP and account, 100 per IP (shared mobile IPs).
- **Self-service** (any signed-in user, either app): `GET/PATCH /auth/me` (email change needs the password and
  re-confirmation), `PATCH /auth/me/password` (signs out other devices), `POST /auth/logout-all`.
- **Email links** (`AuthToken`, hashed, single-use, newest only): confirm email (48 h), reset password (1 h), staff
  invitation (72 h). `POST /auth/forgot-password` answers the same whether or not the email exists. A reset signs the
  account out everywhere. Links point to the storefront for customers and to the admin for staff.
- **Staff accounts** (`/admin/users`, Super Admin only): invite by email or create with a password; change role or
  status (suspending signs them out everywhere); nobody can change their own role or status, and the last active
  Super Admin can never be demoted or disabled (rows are locked, so even simultaneous changes are safe).
- **Audit log**: staff sign-ins and every staff-account change, with before/after values and IP.
- **API docs** in production require HTTP Basic sign-in as an active Super Admin or Admin.
- Expired sessions and old email tokens are deleted daily by the server.

### Catalogue

- **Visibility**: the storefront shows products with status `ACTIVE` whose category is active and has only active
  ancestors. Deactivating a category hides its whole branch. `DRAFT`, `INACTIVE` and `ARCHIVED` products are admin
  only; admin lists hide `ARCHIVED` unless asked.
- **Categories**: up to 3 levels; moves are checked for loops and depth; names are unique within a parent; a category
  with subcategories cannot be deleted, and one with products only with `?reassignTo=` (products move in the same
  transaction). Counts on the storefront tree include subcategories.
- **Variants**: each colour or size is its own product. `POST /admin/products/:id/duplicate` copies one (new SKU
  `…-COPY`, new slug, images and fitments copied, no stock, `DRAFT`).
- **Pricing** (`utils/pricing.ts`, the single rule for responses, SQL filters and later checkout): the sale price
  applies when set, below the price, and inside its optional start/end window. Responses give `price` (what the
  customer pays now), `originalPrice`, `onSale`, `discountPercent` (rounded down) and `saleEndsAt`. Price filters
  and price sorting use the same rule in SQL, so a sale item sorts by its sale price.
- **Search and filters** (`GET /products`): `q` (every word must match name, SKU or brand; trigram-indexed, ranked by
  similarity), `category` (with subcategories), `brand` (one or more), `make`/`model`/`year` (products fitting that
  vehicle, plus universal products; a fitment without a model fits every model, missing years are open-ended),
  `minPrice`/`maxPrice`, `onSale`, `inStock`, `featured`, `bestSeller`. Out-of-stock products always come last.
  Unknown slugs return an empty page rather than an error.
- **Fitment**: `isUniversal` products match every vehicle. When fitments are sent without `isUniversal`, the product
  becomes universal exactly when the list is empty. Each model must belong to its make.
- **Stock** is never edited directly: opening stock on create, then `POST /admin/inventory/adjustments` (restock,
  return, damage, stock-take), later orders. Rows are locked in id order, every change writes an
  `InventoryTransaction`, stock cannot go below zero, and a batch is all or nothing.
- **Low-stock alerts**: when a change takes stock to or below the product's threshold (or the store default, 5), or
  to zero, every active Super Admin, Admin and Inventory Manager gets a `LOW_STOCK` notification. Only the crossing
  alerts, not every later sale. The storefront shows `stockStatus` (`IN_STOCK`, `LOW_STOCK`, `OUT_OF_STOCK`) and,
  when low, `lowStockQuantity` ("Only 3 left"), never the exact stock otherwise.
- **Deleting**: `DELETE /admin/products/:id` archives. `?hard=true` deletes permanently, needs Admin or Super Admin,
  and is refused for products that have ever been ordered. Brands, makes and models in use cannot be deleted.
- **Images**: JPG, PNG or WebP, up to 5 MB each, 8 per request and 12 per product. The type is checked from the
  file's magic bytes as well as the declared type; Sharp re-encodes everything (EXIF rotation applied, metadata
  dropped) to WebP at 1600, 800 and 400 px under random names in `UPLOAD_DIR`, served at `/uploads` with a one-year
  immutable cache. The first image becomes the main image; deleting the main image promotes the next. Category
  images and brand/make logos use the same pipeline.
- **Bulk actions** (`PATCH /admin/products/bulk`, up to 200 ids, one transaction): activate, deactivate, draft,
  archive, feature/unfeature, best seller on/off, set category, set brand, apply a percent discount (rounded to whole
  shillings, with an optional window) or clear it.
- **Audit**: every catalogue, image and stock write is in the audit log with before/after values.
- **Views**: `POST /products/:slug/view` counts once per IP per 30 minutes (in memory) and feeds the `popular` sort.

### Cart, wishlist and coupons

- **Guest carts**: the first `POST /cart/items` without a token creates a cart and returns `cartToken` (random,
  stored hashed). The storefront keeps it (e.g. localStorage) and sends it back in the `x-cart-token` header. A guest
  cart expires 30 days after its last change and is pruned daily.
- **Customer carts**: with a storefront Bearer token the cart belongs to the customer. If a guest token is sent too,
  the guest cart is merged once and deleted: for a product in both, the larger quantity wins; the customer's own
  coupon wins, otherwise the guest coupon is taken over. `cartToken` is then `null`, so the client can drop it.
- **Live prices**: cart lines store only quantity. Every response re-reads price, discount and stock and flags
  lines as `UNAVAILABLE`, `OUT_OF_STOCK` or `INSUFFICIENT_STOCK`; `canCheckout` is false while any line has an
  issue. Adding or raising a quantity beyond stock is refused (409); lowering is always allowed. Limits: 99 per
  line, 50 lines. Cart rows are locked (`FOR UPDATE`) while they change, so parallel adds cannot overshoot stock.
- **Free-delivery nudge**: `freeDeliveryThreshold` and `amountToFreeDelivery` come from store settings.
- **Coupons**: `POST /cart/coupon` (rate limited, 20 per 15 min per IP) previews a code against the cart: active,
  inside its window, under its total and per-customer limits ("sign in to use" for guests on per-customer
  coupons), above its minimum spend. Percentage (capped by `maxDiscount`), fixed amount or free delivery; never more
  than the subtotal. A code that stops qualifying stays on the cart with `valid: false` and a message. Checkout
  (Phase 6) re-checks it inside the order transaction and records the redemption.
- **Coupon admin** (`/admin/coupons`, Super Admin and Admin): CRUD with usage totals; a used coupon cannot change
  its code or be deleted (deactivate it instead).
- **Wishlist** (`/wishlist`, signed-in customers): save/remove are idempotent `PUT`/`DELETE` and return the saved
  ids, `GET /wishlist/ids` lets cards show hearts cheaply, `POST /wishlist/merge` folds in hearts saved while signed
  out. Up to 200 items; products that leave the shop are hidden.

### Checkout and orders

- **Addresses** (`/account/addresses`, signed-in customers): up to 10, exactly one default (the first address,
  or the one marked default; deleting it promotes the next). Phones are normalised (0712… → 254712…). The
  delivery zone is matched from county and town (a zone listing the town, else a county-wide zone with no towns),
  unless the customer picks one.
- **`GET /checkout/options`**: active zones with fees and days, pickup on/off and address, guest checkout on/off,
  payment instructions and the free-delivery threshold, in one request for the checkout screen.
- **`POST /checkout/quote`**: the total as it would be placed now: live prices, stock, the cart's coupon and the
  delivery fee for the chosen zone (or the saved address's zone), with `problems` (field or line + message) and
  `canPlaceOrder`.
- **`POST /checkout`** (guests with `x-cart-token`, customers with their Bearer token; rate limited 30 per 15 min
  per IP), one transaction:
  1. the cart is locked; the `Idempotency-Key` header (required) is checked, so a retry or a double tap returns
     the order already placed (200) instead of a second one;
  2. the cart's products are locked in id order (the same order as stock adjustments and cancellations, so they
     never deadlock), and the coupon row is locked so its usage limit holds under concurrency;
  3. prices, stock, coupon and fee are re-checked: unavailable or short lines and a coupon that no longer
     applies are a 409 with details; `expectedTotal` (optional) refuses a total that changed since the quote;
  4. the order (`CAN-YYMM-NNNNN` from `Counter`), item snapshots, the first status history row and a delivery
     record are written; stock is taken with a guarded update (never below zero) and `SALE` ledger rows; the
     coupon use is recorded; low-stock alerts fire; the cart is emptied; order staff get an in-app alert.
     After commit the customer gets a confirmation email (with the payment instructions) and the store gets an
     alert at `orderAlertEmail` (or the store email). Guests must give name, email and phone; customers default to
     their account details. Delivery fee: free with a free-delivery coupon, or when the total after discount
     reaches the zone's threshold (else the store-wide one); pickup is free.
- **No online payment.** Orders start `PENDING` / `UNPAID`. Staff record payments in the admin
  (`PATCH /admin/orders/:id/payment`): UNPAID → PAID (optional reference such as the M-Pesa code they received),
  PAID → UNPAID to correct a mistake, PAID → REFUNDED for a cancelled order.
- **Status flow** (`PATCH /admin/orders/:id/status`, order staff): PENDING → CONFIRMED → PROCESSING →
  READY_FOR_DISPATCH → SHIPPED → DELIVERED. Pickup orders skip SHIPPED (collected = DELIVERED). CANCELLED is
  possible any time before delivery and returns stock (`ORDER_CANCELLED` ledger rows) and the coupon use;
  REFUNDED follows DELIVERED for paid orders only (returned goods) and restocks (`RETURN`). Stock goes back
  exactly once: the first writer to set `stockReleasedAt` does it. Every change writes a history row (the note is
  shown to the customer), an audit row, an in-app notification for the customer and an email for the main steps.
  The admin order shows `nextStatuses`; internal `adminNotes` never reach the customer.
- **Customers** (`/orders`): their orders (lean rows with one thumbnail), detail with timeline and delivery
  status, and cancel while unpaid and in a status the store allows (`customerCancellableStatuses`, default
  PENDING and CONFIRMED). **Guests** track an order at `GET /orders/track?number=…&phone=…` (the phone on the
  order, any format; a wrong pair is a 404; rate limited 20 per 15 min).
- **Admin list** (`/admin/orders`, every staff role can read): search by order number, name, email or phone (any
  format), filter by status (several), payment, method, guest/account and Nairobi date range, sort by date or
  total; `/admin/orders/counts` for the status tabs (plus delivered-but-unpaid orders to chase).

### Delivery

- **Zones** (`/admin/delivery/zones`; Super Admin and Admin change them, all staff read): name, county, the towns
  or estates covered (none = the whole county), fee, an optional free-delivery threshold (overrides the
  store-wide one), estimated days and display order. Two active zones in one county cannot share a town, and a
  county has at most one county-wide zone, so address matching is never ambiguous. Fee changes apply to new
  orders only (orders keep the fee they were charged). A zone an order has used cannot be deleted, only
  deactivated; deleting an unused zone just clears it from saved addresses.
- **Public** (cacheable): `GET /delivery/zones`, and `GET /delivery/zones/match?county=&town=` for "Delivery to
  Westlands: KSh 300, today or tomorrow" on product pages.
- **Delivery records**: one per order, created at checkout with the zone and an estimated date (the zone's latest
  day, as a Nairobi date). The dispatch board (`/admin/deliveries`; all staff read, order staff change) shows
  who, where, the address, and what the rider collects (the total while unpaid, 0 once paid or cancelled);
  filters: open work (including goods still out on a cancelled order, to be returned), a day's run sheet by estimated date, status, zone, method, and search by order number,
  customer, phone, rider or tracking reference.
- **Assignment** (`PATCH /admin/deliveries/:id`): courier, rider name and phone, tracking reference, estimated
  date, internal notes. Customers see the rider only while the order is on its way, never the notes.
- **Status** (`PATCH /admin/deliveries/:id/status`): PENDING → SCHEDULED → DISPATCHED → IN_TRANSIT → DELIVERED;
  FAILED can be rescheduled, dispatched again or RETURNED. The order follows: dispatching ships it (it must be
  READY_FOR_DISPATCH, else 409), DELIVERED completes it, each with the order's own history, notification and
  email (the dispatch email names the rider). FAILED notifies and emails the customer. Pickup deliveries only go
  PENDING → DELIVERED (collected, once the order is ready). For a cancelled or refunded order only RETURNED is
  possible; cancelling the order is what restocks it. Moving the order itself (Phase 6) keeps the delivery in
  step the other way.

### Administration and analytics

- **Settings** (`/admin/settings`; all staff read, Super Admin and Admin change): store name, contacts, address,
  opening hours, social links, WhatsApp number, payment instructions, guest checkout, pickup, free-delivery
  threshold, which statuses customers may cancel, order-alert email, low-stock default, SEO defaults and homepage
  highlights. `PATCH` is partial and strict; phones are normalised. Logo: `POST/DELETE /admin/settings/logo`.
  The storefront reads `GET /settings/public` (cacheable), which leaves out internal fields (alert email,
  low-stock default, cancellation rules).
- **Banners** (`/admin/banners`, catalogue staff): HERO and PROMO placements, desktop and mobile images, a CTA
  link (a site path or an https URL), an optional live window, reorder per placement.
- **Home** (`GET /home`, cacheable): one call for the storefront home page on a phone: live hero and promo
  banners, featured categories and brands that have products, and 8-item in-stock rails (featured, best sellers,
  new arrivals, on sale), plus highlights.
- **Notifications**: the same API for customers (`/notifications`) and staff (`/admin/notifications`): paged list
  with the unread count in `meta`, `GET /unread-count` for the badge, mark one or all read, delete one, clear read.
  Read notifications older than 90 days are pruned daily.
- **Reviews**: any signed-in customer may review a product once (`POST /reviews`, 409 after that); a delivered
  order containing it marks the review _verified purchase_. Reviews start PENDING and notify catalogue staff;
  editing sends a review back to PENDING. Public `GET /products/:slug/reviews` shows approved reviews only, with
  the author as "Wanjiru K." (never full name or email), sorting, a star filter and a summary (average, count,
  1–5 distribution). Moderation (`/admin/reviews`, catalogue staff): queue, counts, approve/reject with an optional
  public reply, reply, delete, all audited. Product `ratingAverage`/`ratingCount` are recomputed from approved
  reviews inside the same transaction, with the product row locked.
- **Customers** (`/admin/customers`; order staff read, Super Admin and Admin change status): list with order count,
  paid total and last order (search by name, email or phone in any Kenyan format; sort newest, name, most orders,
  top spenders, recent order); detail with addresses, the 10 latest orders, review and wishlist counts. Never the
  password hash or sessions. `PATCH /:id/status` suspends, disables or reactivates; anything but ACTIVE signs the
  customer out everywhere. Audited with an optional reason.
- **Audit log** (`GET /admin/audit-logs`, Super Admin and Admin, read only): every administrative write and admin
  sign-in with the staff member, before/after values, IP and user agent; filter by entity (one order's history), staff
  member, action or prefix (`order.`) and Nairobi day.
- **Reports** (`/reports/*`). Days are Nairobi calendar days (SQL buckets `AT TIME ZONE 'Africa/Nairobi'`); empty
  days still appear in series; ranges default to the last 30 days and are capped at 366. _Sales_ = orders not
  cancelled or refunded, by the day placed; _revenue_ = orders marked paid, by the day paid.
  - `dashboard` (all staff, tailored): today and this month, open orders by status, unpaid live orders, a 30-day
    chart and the 5 latest orders (order staff); out-of-stock, low-stock and pending reviews (catalogue staff);
    customer totals (management); top 5 products (everyone). Sections a role does not cover are `null`.
  - `sales?groupBy=day|week|month` (order staff): series and totals (orders, gross sales, discounts, delivery fees,
    cancelled, paid orders, revenue, average order value, items sold), by status and delivery method.
  - `best-sellers?by=quantity|revenue` (all staff): products with current stock, and by category.
  - `monthly?year=` (management): 12 months of the above plus new customers.
  - `stock` (catalogue staff): products, out of stock, low stock, units, stock value at selling price and at cost,
    by category. The low-stock product list is `GET /admin/products/low-stock`.
  - `customers` (management): new customers per period, buyers, repeat rate, guest vs account orders, top spenders.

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

## 3. Database schema

**Source of truth: [`prisma/schema.prisma`](../prisma/schema.prisma)** (every model and field is commented there).
Migrations, applied in order:

| Migration       | Contents                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------- |
| `…_extensions`  | `pg_trgm`, for the trigram search indexes                                                      |
| `…_init`        | all tables, enums, foreign keys and indexes (generated by Prisma)                              |
| `…_constraints` | rules Prisma cannot express: `CHECK` constraints and partial unique indexes (hand-written SQL) |

Money columns are `Decimal(12,2)` in KES; code does arithmetic in integer cents (`src/utils/money.ts`). Times are
stored in UTC; reports group by Nairobi time.

**No payment integration.** The website takes no payments and connects to no payment provider. Customers pay the
shop directly (on delivery or in store); staff then mark the order paid in the admin. Settings hold a
`paymentInstructions` text that the storefront shows at checkout.

### Tables

| Area       | Table                         | Purpose and key fields                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity   | `User`                        | customers and staff; `fullName`, `email` (unique), `phone` (unique, normalised `2547…`), `passwordHash`, `role` (`SUPER_ADMIN`, `ADMIN`, `INVENTORY_MANAGER`, `ORDER_MANAGER`, `CUSTOMER`), `status` (`ACTIVE`, `SUSPENDED`, `DISABLED`), `emailVerifiedAt`, `lastLoginAt`                                                                                                                                                                                                              |
|            | `Session`                     | one row per refresh token (hashed); `client` (`STOREFRONT`/`ADMIN`); `familyId` for rotation and stolen-token detection; `expiresAt`, `revokedAt`, `replacedAt`                                                                                                                                                                                                                                                                                                                         |
|            | `AuthToken`                   | hashed single-use tokens for email verification and password reset                                                                                                                                                                                                                                                                                                                                                                                                                      |
|            | `Address`                     | customer delivery addresses: recipient, phone, county, town, area, street, landmark, optional delivery zone, `isDefault`                                                                                                                                                                                                                                                                                                                                                                |
| Catalogue  | `Category`                    | tree via `parentId`; `slug` (unique), `status`, `isFeatured`, `sortOrder`, image, SEO fields                                                                                                                                                                                                                                                                                                                                                                                            |
|            | `Brand`                       | product brands (Baseus, Ugreen…); `slug`, logo, `status`                                                                                                                                                                                                                                                                                                                                                                                                                                |
|            | `VehicleMake`, `VehicleModel` | for vehicle-specific accessories                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
|            | `Product`                     | `name`, `slug`, `sku` (unique), descriptions, `price`, `discountPrice` + optional window, `costPrice` (admin only), category, brand, `stockQuantity`, `lowStockThreshold`, `status` (`DRAFT`, `ACTIVE`, `INACTIVE`, `ARCHIVED`), `isFeatured`, `isBestSeller`, `badge`, `isUniversal`, `specs` (JSON), rating aggregates, `soldCount`, `viewCount`, SEO fields                                                                                                                          |
|            | `ProductImage`                | WebP at 1600/800/400 px (`url`, `mediumUrl`, `thumbUrl`), `alt`, `isPrimary` (the "main image"), `sortOrder`                                                                                                                                                                                                                                                                                                                                                                            |
|            | `ProductFitment`              | product ↔ make (+ optional model and years)                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Shopping   | `Cart`, `CartItem`            | cart of a customer or a guest token; items hold quantity only (prices read live)                                                                                                                                                                                                                                                                                                                                                                                                        |
|            | `WishlistItem`                | customer ↔ product                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
|            | `Coupon`, `CouponRedemption`  | `PERCENTAGE`, `FIXED_AMOUNT` or `FREE_DELIVERY`; minimum subtotal, cap, window, usage limits; one redemption per order                                                                                                                                                                                                                                                                                                                                                                  |
| Orders     | `Order`                       | `orderNumber` (`CAN-2612-00042`), customer snapshot (name, email, phone), `subtotal`, `discountTotal`, `deliveryFee`, `totalAmount`, `status` (`PENDING` → `CONFIRMED` → `PROCESSING` → `READY_FOR_DISPATCH` → `SHIPPED` → `DELIVERED`, or `CANCELLED` / `REFUNDED`), `paymentStatus` (`UNPAID`, `PAID`, `REFUNDED`, set by staff) with optional `paymentReference` and `paidAt`, `deliveryMethod` (`DELIVERY`, `PICKUP`), address snapshot, notes, `idempotencyKey`, `stockReleasedAt` |
|            | `OrderItem`                   | snapshot of name, SKU, image, unit price, quantity, subtotal                                                                                                                                                                                                                                                                                                                                                                                                                            |
|            | `OrderStatusHistory`          | every status change, who made it and a note                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Delivery   | `DeliveryZone`                | admin-set areas: county, towns, `fee`, free-delivery threshold, estimated days, active/order                                                                                                                                                                                                                                                                                                                                                                                            |
|            | `Delivery`                    | one per order: zone, method, status (`PENDING` … `DELIVERED`, `FAILED`, `RETURNED`), courier, rider name/phone, tracking reference, estimated date, notes                                                                                                                                                                                                                                                                                                                               |
| Operations | `Review`                      | rating 1–5, title, comment, moderation `status`, verified purchase, admin reply; one per customer per product                                                                                                                                                                                                                                                                                                                                                                           |
|            | `InventoryTransaction`        | stock ledger: type (`RESTOCK`, `SALE`, `ORDER_CANCELLED`, `RETURN`, `ADJUSTMENT`, `DAMAGE`), change, quantity after, order, reason, who                                                                                                                                                                                                                                                                                                                                                 |
|            | `Notification`                | in-app notifications per user (new order, status change, low stock, new review…)                                                                                                                                                                                                                                                                                                                                                                                                        |
|            | `AuditLog`                    | every administrative write: actor, action, entity, before/after, IP                                                                                                                                                                                                                                                                                                                                                                                                                     |
|            | `StoreSetting`                | singleton: store details, contacts, hours, socials, `paymentInstructions`, guest checkout, pickup, free-delivery threshold, low-stock default, statuses a customer may cancel in, trust-bar highlights, SEO defaults                                                                                                                                                                                                                                                                    |
|            | `Banner`                      | homepage hero and promo slots with schedule                                                                                                                                                                                                                                                                                                                                                                                                                                             |
|            | `Counter`                     | atomic counters for order numbers                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

### Integrity rules enforced by the database

- `stockQuantity >= 0`; checkout decrements with
  `UPDATE … SET "stockQuantity" = "stockQuantity" - q WHERE id = … AND "stockQuantity" >= q` (0 rows → out of stock).
- `discountPrice < price`; prices, fees and order amounts never negative; percentage coupons ≤ 100.
- Cart and order quantities > 0; review rating 1–5; fitment `yearFrom <= yearTo`.
- One primary image per product; one default address per customer; one review per customer per product.
- A cart belongs to a customer or a guest token; a `PAID`/`REFUNDED` order has a `paidAt`; settings are a singleton.
- Categories and vehicle makes in use cannot be deleted (`RESTRICT`); deleting a product never deletes order history
  (`OrderItem.productId` becomes null, the snapshot stays).

### Rules enforced in code

- Cancelling or refunding returns stock once (guarded by `stockReleasedAt`), with ledger rows.
- Coupon limits are checked and `usedCount` incremented in the order transaction (a cancellation gives the use
  back).
- Order numbers come from `Counter` inside the order transaction (no duplicates under concurrency).
- Rate limiters run before validation, so malformed requests count towards the limit too.
- The storefront's sign-in relay calls `/auth/*` from its own server and reports the shopper's address in
  `x-client-ip`. The header becomes `req.ip` (rate limits, sessions, audit) only on requests carrying a valid
  `x-internal-key` and only if it is a single valid IP; otherwise it is ignored (`middleware/client-ip.ts`).
- Reports (Phase 9) read `Order`/`OrderItem` rows (revenue = orders marked paid and not refunded), never cached counters.

### Security measures

- **Access is declared by the route's guard** (`requireStaff(roles)`, `requireShopper`, `requireAuth`,
  `optionalShopper`). The router runs it before validation (401/403 before 400), the OpenAPI document derives
  `security`, an "Access:" line and the 401/403 responses from it, and `tests/routes.test.ts` sweeps all routes:
  no token → 401, a customer token on staff routes and a staff token on shopper routes → 401, every staff role
  outside the allowed list → 403, and nonsense ids or empty bodies never produce a 500.
- **Tokens:** HS256 pinned, separate audiences for storefront and admin; refresh tokens and email tokens stored as
  SHA-256 hashes; rotation with reuse detection; staff sessions re-checked against the database on every request.
- **CSRF:** refresh cookies are httpOnly, `Secure` in production and `SameSite=Lax` by default; the cookie-only
  endpoints (`/auth/refresh`, `/auth/logout` and the admin pair) also refuse a browser `Origin` other than their
  own app.
- **Brute force:** sign-in limited per IP + account and per IP; forgot-password per IP + email; coupons, checkout,
  order tracking and reviews per IP; the Basic-auth docs routes count towards the sign-in limit. Constant-time
  login (dummy bcrypt hash for unknown accounts).
- **Input:** Zod on every params/query/body (`.strict()` on writes, so no mass assignment); 1 MB JSON limit;
  hpp; uploads checked by magic bytes, re-encoded to WebP by sharp with a pixel limit, random file names.
  SQL is Prisma or tagged-template raw SQL (bound parameters); `Prisma.raw` only takes internal constants.
- **Output:** mappers decide every field (no password hashes, tokens, cost prices or admin notes in public DTOs);
  errors never include stack traces or database messages in production; logs carry method, path, status and
  time only, with auth headers, cookies and secret-looking fields redacted.
- **Configuration:** env validated at boot (secret lengths; `https://` URLs in production); helmet headers;
  CORS allowlist of the two app origins; docs behind an Admin login in production, Swagger UI loaded with
  Subresource Integrity.
- **Dependencies:** `npm audit --omit=dev` is clean. Two packages under the Prisma CLI are pinned to patched
  releases with npm `overrides`: `effect` (config loader) and `mysql2` (unused here; Postgres only). Remove the
  overrides once Prisma ships with the fixed versions. Vitest 3 has dev-only advisories (its browser-mode mocker and worker
  pool); they don't ship in the image and are revisited when npm resolves Vitest 4's peer dependencies.

---

## 4. Folder structure

```
car-accessories-nbo-backend/
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   ├── seed-data.ts                 # reference + sample data
│   └── seed.ts                      # super admin, categories, brands, makes, zones, settings, sample products
├── prisma.config.ts
├── src/
│   ├── app.ts                       # express app: middleware, routes, docs, error handler (no listen)
│   ├── server.ts                    # listen + graceful shutdown
│   ├── config/   env.ts, constants.ts
│   ├── lib/      prisma.ts, logger.ts, openapi.ts, api-router.ts, mailer.ts, storage.ts, audit.ts
│   ├── middleware/ auth.ts, origin.ts, validate.ts, error-handler.ts, not-found.ts, rate-limit.ts, cache.ts,
│   │             upload.ts
│   ├── utils/    api-error.ts, async-handler.ts, response.ts, pagination.ts, slug.ts, zod.ts,
│   │             money.ts, sequence.ts, phone.ts, pricing.ts, file-type.ts
│   ├── modules/  system, auth, users, customers, addresses, categories, brands, vehicles, products,
│   │             product-images, inventory, cart, wishlist, coupons, checkout, orders, delivery, reviews,
│   │             notifications, settings, banners, home, reports, audit
│   ├── routes/index.ts              # mounts every module router under /api/v1
│   └── generated/prisma/            # Prisma client (generated, gitignored)
├── tests/                           # setup, helpers, route sweep (routes.test.ts), security tests
├── docs/ARCHITECTURE.md
├── .github/workflows/ci.yml, deploy.yml
├── scripts/deploy.sh, backup.sh   # run on the server
├── deploy/Caddyfile.carapi
├── DEPLOY.md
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
- [x] helmet, CORS allowlist, hpp, body limit, per-IP rate limit (storefront server exempt with shared key; relayed sign-ins keep the shopper's IP)
- [x] `/health` with DB ping, `GET /api/v1`, Swagger UI at `/api/docs` (off in production until Phase 3)
- [x] Graceful shutdown
- [x] Dockerfile, docker-compose (API + Postgres), GitHub Actions CI
- [x] Tests: envelope, errors, validation, rate limiting, CORS, request ID, health, docs, utilities

### Phase 2 — Database models and migrations ✅

- [x] Full Prisma schema (section 3): 28 tables; migrations for `pg_trgm`, tables, and `CHECK` / partial unique rules
- [x] Trigram search indexes declared in the schema (no migration drift)
- [x] `money` (integer-cent arithmetic) and `sequence` (concurrency-safe order numbers) utilities
- [x] Idempotent seed: super admin, 35 categories, brands, 14 makes / 77 models, 5 delivery zones, store settings,
      banners; `--demo` adds 28 sample products, `--remove-demo` deletes them
- [x] Tests: database constraints, money, order numbers under concurrency, seed idempotency

### Phase 3 — Authentication and authorization ✅

- [x] Register, sign in with email or phone, refresh rotation with reuse detection, sign out, sign out everywhere
- [x] Separate storefront and admin sessions (cookies, token audiences, `Session.client`), live staff checks
- [x] Email confirmation, forgot/reset password, change password, profile update; mailer (logs when SMTP is unset)
- [x] `requireAuth`, `optionalAuth`, `requireStaff(roles)`, role groups; audit log helper
- [x] Staff management (`/admin/users`): invite, roles, suspend, sign out everywhere, last-Super-Admin protection
- [x] API docs behind an admin login in production; daily pruning of expired sessions and tokens
- [x] Tests: 70 new (registration, sign-in, rate limits, rotation and theft detection, verification, resets, roles,
      staff management incl. a concurrency test, docs protection)

### Phase 4 — Categories, brands and product management ✅

- [x] Category tree (3 levels, reorder, safe moves and deletes), brands, vehicle makes/models and product fitment
- [x] Product CRUD, discounts with time windows, featured/best seller, archive vs delete, duplicate, bulk actions
- [x] Storefront search/filter/sort/pagination (sale-aware prices, vehicle fitment), product page, related, suggest,
      view counting
- [x] Image uploads (magic-byte validation, WebP 400/800/1600, main image, reorder, alt text) for products,
      category images and brand/make logos
- [x] Inventory adjustments with a locked, all-or-nothing ledger; low-stock list and alerts
- [x] Tests: 58 new (pricing, storage, categories, brands, vehicles, storefront and admin products, images,
      inventory and alerts)

### Phase 5 — Shopping cart and wishlist ✅

- [x] Guest carts (hashed token, 30-day expiry) and customer carts, merge on sign-in
- [x] Live pricing and availability with per-line issues, locked stock checks, free-delivery nudge
- [x] Coupon preview on the cart (rate limited) and coupon admin for Super Admin/Admin
- [x] Wishlist with idempotent save/remove, ids endpoint and sign-in merge
- [x] Tests: 22 new (coupon rules and admin, guest and customer carts, merge, concurrency, coupon limits,
      wishlist)

### Phase 6 — Checkout and order management ✅

- [x] Customer delivery addresses (`/account/addresses`) with zone matching
- [x] Checkout options, quote and place order (locked stock, coupon limits, delivery fee, idempotency key,
      expected total), confirmation and store alert emails, staff alerts
- [x] Order lifecycle with allowed transitions, status history, stock and coupon return, customer notifications
      and emails; customer orders and cancellation; guest tracking by order number + phone
- [x] Admin orders: list/search/filter, counts, status changes, payments recorded by staff, internal notes, audit
- [x] Rate limiters moved ahead of validation on every route
- [x] Tests: 26 new (addresses, quote, guest and customer checkout, idempotent retries, stock and coupon races,
      cancellation, tracking, admin lifecycle, payments, refunds, roles)

### Phase 7 — Payments ❌ removed

- No payment integration (client decision). Staff mark orders paid/refunded in the admin (Phase 6), with an optional
  reference note; customers see `paymentInstructions` from settings.

### Phase 8 — Delivery management ✅

- [x] Admin delivery zones with town-overlap checks, reorder, safe delete; public zone list and place lookup
- [x] Delivery records with estimated dates, rider/courier assignment, dispatch board with run-sheet filters and
      amount to collect
- [x] Delivery status flow kept in step with the order (dispatch ships, delivered completes), failed-delivery
      notice, pickup collection, returns for cancelled orders; rider shown to customers while on the way
- [x] Tests: 8 new (public zones, zone admin and overlaps, roles, full dispatch-to-doorstep run, failed
      attempts, pickup, returns, dispatch board filters)

### Phase 9 — Administration and analytics ✅

- [x] Store settings (public and admin views, logo), homepage banners and the one-call `GET /home`
- [x] Notifications for customers and staff (unread count, read, clear, 90-day pruning)
- [x] Reviews with verified purchases, moderation, public replies and locked rating recomputation
- [x] Admin customers: list with order totals, details, suspend/reactivate with session revocation
- [x] Reports: role-tailored dashboard, sales/revenue, best sellers, monthly, stock value, customers (Nairobi days)
- [x] Tests: 21 new (settings, banners and home, notifications, reviews, customers, reports and their role guards)

### Phase 10 — Testing, security and API documentation ✅

- [x] Security review and fixes: Origin check on cookie-only auth endpoints, sign-in limit on every docs route,
      review-writing limit, guards run before validation everywhere, `https://` URLs enforced in production,
      SRI on the docs UI, 4xx mapping for malformed requests, production warning when SMTP is missing,
      dependency audit (production clean)
- [x] Route sweep tests over all 168 routes (auth, customer/staff separation, 103 wrong-role checks, no 500 on
      nonsense input) plus security tests (CSRF, CORS, headers, rate limits, malformed input, no secrets in
      responses)
- [x] OpenAPI: access line and 400/401/403/404/413/429 responses per route from the guards, shared `Error` schema
- [x] Deploy: `scripts/deploy.sh` (with rollback hint), `scripts/backup.sh`, Caddy block, manual GitHub Actions
      deploy (CI first, pinned SSH host key), [DEPLOY.md](../DEPLOY.md); API port moved to 4300 (4200 is Spa
      Supplies on the shared server)
- [x] Audit log viewer `GET /admin/audit-logs` (Super Admin, Admin): filters by entity, staff member, action or
      prefix, and Nairobi day; the writes were audited since Phase 3 but could not be read
- [x] Tests: 15 new (290 total)
