# Car Accessories NBO — Backend API

REST API for **Car Accessories NBO**, a Nairobi shop selling premium car accessories (seat covers, floor mats,
steering wheel covers, organisers, chargers, sunshades, fragrances, exterior and vehicle-specific accessories).

It serves two clients:

| Repo                             | Purpose                                                                  |
| -------------------------------- | ------------------------------------------------------------------------ |
| `car-accessories-nbo-storefront` | Customer site (mobile-first): catalogue, cart, checkout, orders, account |
| `car-accessories-nbo-admin`      | Staff dashboard: products, stock, orders, delivery, customers, reports   |

No payments are taken on the website: customers pay the shop directly and staff mark orders paid.

**Stack:** Node 22 · Express 5 · TypeScript · Prisma 7 · PostgreSQL 16 · Zod 4 · Vitest

The full design (modules, database schema, roles, roadmap and progress) is in
**[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

---

## Getting started

Requirements: Node.js 22+, Docker (for Postgres), npm.

```bash
cp .env.example .env
docker compose up -d postgres          # Postgres on 127.0.0.1:5442
docker compose exec postgres createdb -U can can_test   # test database (once)
npm install                            # also generates the Prisma client
npm run db:migrate                     # apply migrations
npm run db:seed -- --demo              # super admin, categories, zones, settings + sample products
npm run dev                            # http://localhost:4000
```

Check it is running:

```bash
curl http://localhost:4000/health
```

API docs (development): <http://localhost:4000/api/docs>.

### Using a Postgres you already have

Point `DATABASE_URL` and `DATABASE_URL_TEST` in `.env` at two **separate** databases. The test suite empties every
table in `DATABASE_URL_TEST` and refuses to run if it is the same as `DATABASE_URL`.

### Ports

Chosen so this stack can run on the same server as the other client projects:

| Setting              | Default | Used for                                                   |
| -------------------- | ------- | ---------------------------------------------------------- |
| `PORT`               | `4000`  | `npm run dev` / `npm start`                                |
| `POSTGRES_HOST_PORT` | `5442`  | Postgres published on 127.0.0.1 by docker compose          |
| `API_PORT`           | `4300`  | API container published on 127.0.0.1 (`docker compose up`) |

## Scripts

| Script                            | What it does                                                                                   |
| --------------------------------- | ---------------------------------------------------------------------------------------------- |
| `npm run dev`                     | Start with reload (tsx watch)                                                                  |
| `npm run build` / `npm start`     | Compile to `dist/` / run the compiled server                                                   |
| `npm run typecheck`               | TypeScript, no output                                                                          |
| `npm run lint`                    | ESLint                                                                                         |
| `npm run format` / `format:check` | Prettier                                                                                       |
| `npm test`                        | Vitest against `DATABASE_URL_TEST` (migrations applied automatically)                          |
| `npm run db:migrate`              | Create/apply migrations in development                                                         |
| `npm run db:deploy`               | Apply migrations (production)                                                                  |
| `npm run db:seed`                 | Seed reference data and the super admin (`-- --demo` / `-- --remove-demo` for sample products) |
| `npm run db:seed:prod`            | Same, from the compiled build (inside the Docker container)                                    |
| `npm run db:studio`               | Prisma Studio                                                                                  |

## Testing

```bash
npm test
```

Tests run against a real PostgreSQL database (`DATABASE_URL_TEST`), one file at a time, with every table emptied
before each file. Stock, money and order logic is tested against real transactions, not mocks.

Before a change is considered done: `npm run typecheck && npm run lint && npm run format:check && npm test`.
CI (GitHub Actions) runs the same checks plus `npm run build` on every push and pull request.

## Authentication (summary)

- Customers: `POST /api/v1/auth/register` or `/auth/login` (email **or** phone). Staff: `POST /api/v1/admin/auth/login`.
- The response body has a 15-minute access token (send `Authorization: Bearer …`); the refresh token is an httpOnly
  cookie (`can_rt` storefront, `can_admin_rt` admin). Call the matching `/refresh` endpoint with
  `credentials: 'include'` to get a new access token.
- The first Super Admin comes from the seed (`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`); further staff are invited
  from `/api/v1/admin/users`.
- Without `SMTP_HOST`, emails (confirmation, password reset, staff invitations) are written to the log instead of
  sent.

Full design: [docs/ARCHITECTURE.md › Authentication](docs/ARCHITECTURE.md#authentication).

## Catalogue (summary)

- Storefront: `GET /api/v1/products` (search, filters incl. "fits my car", sorting), `/products/:slug`,
  `/products/:slug/related`, `/products/suggest?q=`, `/categories`, `/brands`, `/vehicles/makes`.
- Admin: `/api/v1/admin/products` (CRUD, bulk actions, duplicate, low stock), `/admin/products/:id/images`,
  `/admin/categories`, `/admin/brands`, `/admin/vehicles`, `/admin/inventory` (stock adjustments and ledger).
- Uploaded images are stored as WebP (1600/800/400 px) in `UPLOAD_DIR` and served at `/uploads`; in Docker that
  folder is the `uploads` volume, so back it up with the database.

Full rules: [docs/ARCHITECTURE.md › Catalogue](docs/ARCHITECTURE.md#catalogue).

## Cart, wishlist and coupons (summary)

- `/api/v1/cart`: guests get a `cartToken` and send it back in `x-cart-token`; signing in merges the guest cart.
  Prices and stock are read live on every call; `POST /cart/coupon` previews a coupon.
- `/api/v1/wishlist`: signed-in customers only. Coupons are managed at `/api/v1/admin/coupons`.

Full rules: [docs/ARCHITECTURE.md › Cart, wishlist and coupons](docs/ARCHITECTURE.md#cart-wishlist-and-coupons).

## Checkout and orders (summary)

- `GET /api/v1/checkout/options`, `POST /checkout/quote`, `POST /checkout` (send an `Idempotency-Key` header per
  order attempt). No online payment: orders start unpaid and staff mark them paid in the admin.
- Customers: `/api/v1/account/addresses`, `/api/v1/orders` (list, detail, cancel). Guests:
  `GET /api/v1/orders/track?number=…&phone=…`.
- Admin: `/api/v1/admin/orders` (list, counts, status, payment, notes).

Full rules: [docs/ARCHITECTURE.md › Checkout and orders](docs/ARCHITECTURE.md#checkout-and-orders).

## Delivery (summary)

- Public: `GET /api/v1/delivery/zones`, `GET /api/v1/delivery/zones/match?county=…&town=…`.
- Admin: `/api/v1/admin/delivery/zones` (zones and fees), `/api/v1/admin/deliveries` (dispatch board: rider,
  tracking, status; dispatching and delivering move the order too).

Full rules: [docs/ARCHITECTURE.md › Delivery](docs/ARCHITECTURE.md#delivery).

## Administration and analytics (summary)

- Public: `GET /api/v1/settings/public`, `GET /api/v1/home`, `GET /api/v1/products/:slug/reviews`.
- Customers: `/api/v1/reviews` (write and manage own reviews), `/api/v1/notifications`.
- Admin: `/api/v1/admin/settings`, `/admin/banners`, `/admin/reviews` (moderation), `/admin/customers`,
  `/admin/notifications`.
- Reports: `/api/v1/reports/dashboard|sales|best-sellers|monthly|stock|customers` (by role; days in Nairobi time).

Full rules: [docs/ARCHITECTURE.md › Administration and analytics](docs/ARCHITECTURE.md#administration-and-analytics).

## API conventions

- Base path `/api/v1`. Success: `{ "success": true, "data": …, "meta"?: { page, limit, total, totalPages } }`.
- Errors: `{ "success": false, "error": { "code", "message", "details"?: [{ "path", "message" }] } }` with codes
  `VALIDATION_ERROR` 400, `UNAUTHORIZED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409,
  `PAYLOAD_TOO_LARGE` 413, `RATE_LIMITED` 429, `INTERNAL_ERROR` 500.
- Every response carries an `x-request-id` (send your own to correlate logs).
- Prices are in KES.

## Running with Docker

```bash
cp .env.example .env    # set a strong POSTGRES_PASSWORD
docker compose up -d --build
```

The API container applies pending migrations on start, then serves on `127.0.0.1:${API_PORT}` behind Caddy.
Server setup, updates, rollback, backups and the GitHub deploy workflow: **[DEPLOY.md](DEPLOY.md)**.

## Security (summary)

Every route's access comes from its guard and is tested on every route (`tests/routes.test.ts`); tokens are
pinned and stored hashed; cookie endpoints check the request origin; sensitive endpoints are rate limited; inputs
are strictly validated and outputs go through mappers. Details:
[docs/ARCHITECTURE.md › Security measures](docs/ARCHITECTURE.md#security-measures).

## Project status

See the roadmap checklist in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#5-roadmap-and-status).
