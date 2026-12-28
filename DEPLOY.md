# Deploying the Car Accessories NBO API

The API and its Postgres database run in Docker on the shared DigitalOcean server, behind Caddy, next to the other
client stacks. The storefront and admin are deployed separately (their own repos).

| Piece           | Where                                          | Address                                         |
| --------------- | ---------------------------------------------- | ----------------------------------------------- |
| API             | `api` container, published on `127.0.0.1:4300` | `https://api.caraccessoriesnbo.co.ke` (\*)      |
| Postgres 16     | `postgres` container, `127.0.0.1:5442`         | server only                                     |
| Uploaded images | `uploads` Docker volume, served by the API     | `https://api.caraccessoriesnbo.co.ke/uploads/…` |
| Code            | `/srv/car-accessories-nbo/backend`             |                                                 |

(\*) Confirm the final domain with the client; replace it in `deploy/Caddyfile.carapi` and `.env` if different.

Ports on the server: Sams uses API `4100`; Spa Supplies uses API `4200` and Postgres `5440`. This stack uses API
**`4300`** and Postgres **`5442`**, both bound to `127.0.0.1`. Docker-published ports bypass UFW, so binding to
localhost is what keeps them off the internet; only Caddy (80/443) is public.

```
phone ─► https://api.caraccessoriesnbo.co.ke ─► Caddy (TLS) ─► 127.0.0.1:4300 api container ─► postgres container
```

## Cookies and domains (decide before the frontends go live)

Refresh tokens live in httpOnly cookies. Browsers only keep them reliably when the frontend and the API are on the
**same site**:

- **Recommended:** `caraccessoriesnbo.co.ke` (storefront), `admin.caraccessoriesnbo.co.ke` (admin),
  `api.caraccessoriesnbo.co.ke` (API). Keep `COOKIE_SAMESITE=lax`.
- **Frontends on `*.vercel.app` for now (another site than the API):** set `STOREFRONT_URL` and `ADMIN_URL` to
  the Vercel production addresses (not preview URLs, which change on every push and fail the CORS check) and
  `COOKIE_SAMESITE=none`. The storefront signs in through its own relay, so shoppers stay signed in everywhere.
  The admin calls the API directly, so its sign-in cookie is third-party: browsers that block those (Safari on
  iPhone and Mac) sign staff out on every reload. Move the admin to `admin.caraccessoriesnbo.co.ke` when the domain
  is ready, then go back to `COOKIE_SAMESITE=lax`.
- **The API needs HTTPS in any case.** In production it refuses to start unless `STOREFRONT_URL`, `ADMIN_URL` and
  `PUBLIC_API_URL` are `https://`, and HTTPS pages (Vercel) can't call an `http://` API. Point a hostname at the
  server and add the Caddy block (`deploy/Caddyfile.carapi`) before the frontends go anywhere.

`STOREFRONT_URL` and `ADMIN_URL` must be the exact origins (`https://…`, no path): CORS, the refresh/logout origin
check and the links in emails use them.

---

## 1. First-time setup

```bash
# 0. DNS: an A record for api.caraccessoriesnbo.co.ke → the server's public IP
dig +short api.caraccessoriesnbo.co.ke

# 1. Code
sudo mkdir -p /srv/car-accessories-nbo && sudo chown "$USER" /srv/car-accessories-nbo
cd /srv/car-accessories-nbo
git clone https://github.com/JoshuaMusyokar/car-accessories-nbo-backend.git backend
cd backend
git checkout main

# 2. Configuration (see "Production .env" below)
cp .env.example .env
chmod 600 .env
nano .env

# 3. Start Postgres + API. Migrations run automatically when the API container starts.
docker compose up -d --build
docker compose ps
curl -s http://127.0.0.1:4300/health      # {"success":true,"data":{"status":"ok","db":"ok",...}}

# 4. Seed: super admin, categories, brands, vehicle makes, delivery zones, settings, banners.
#    Idempotent; never overwrites what staff have edited. Add `-- --demo` for sample products.
docker compose exec api npm run db:seed:prod

# 5. Caddy: add the site block, validate, reload (Caddy gets the certificate itself)
sudo tee -a /etc/caddy/Caddyfile < deploy/Caddyfile.carapi
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
curl -s https://api.caraccessoriesnbo.co.ke/health
```

Then sign in to the admin, **change the seeded password**, remove `SEED_ADMIN_PASSWORD` from `.env`, and fill in
the store settings (contacts, WhatsApp, payment instructions, delivery zones and fees).

Before go-live, remove sample products if you seeded them: `docker compose exec api npm run db:seed:prod -- --remove-demo`.

### Production `.env`

Generate each secret separately with `openssl rand -base64 48`. The API refuses to start if a required value is
missing, a secret is too short, or a URL is not `https://` (the logs say which).

```ini
NODE_ENV=production
PORT=4000
STOREFRONT_URL=https://caraccessoriesnbo.co.ke
ADMIN_URL=https://admin.caraccessoriesnbo.co.ke
PUBLIC_API_URL=https://api.caraccessoriesnbo.co.ke
LOG_LEVEL=info

JWT_ACCESS_SECRET=<openssl rand -base64 48>
JWT_ACCESS_TTL=15m
CUSTOMER_SESSION_TTL=30d
STAFF_SESSION_TTL=7d
COOKIE_SAMESITE=lax

UPLOAD_DIR=/app/uploads
MAX_UPLOAD_MB=5

# Without SMTP, no email is sent (order confirmations, password resets, alerts); a warning is logged at start.
SMTP_HOST=<provider host>
SMTP_PORT=587
SMTP_USER=<user>
SMTP_PASS=<password or API key>
MAIL_FROM="Car Accessories NBO <no-reply@caraccessoriesnbo.co.ke>"

# Same value as the storefront's INTERNAL_API_KEY (server-side rendering skips the per-IP limit).
INTERNAL_API_KEY=<openssl rand -base64 48>

# First super admin (only created if the email is new). Remove the password after the first sign-in.
SEED_ADMIN_EMAIL=<owner's email>
SEED_ADMIN_PASSWORD=<temporary strong password, 10+ characters>
SEED_ADMIN_NAME=<owner's name>

# docker compose
POSTGRES_USER=can
POSTGRES_PASSWORD=<openssl rand -hex 24>     # letters and digits only (it goes into a URL)
POSTGRES_DB=car_accessories_nbo
POSTGRES_HOST_PORT=5442
API_PORT=4300
```

`DATABASE_URL` for the API container is built by `docker-compose.yml` from the `POSTGRES_*` values. To run Prisma
from the host, add `DATABASE_URL=postgresql://can:<password>@127.0.0.1:5442/car_accessories_nbo`.

---

## 2. Updating

On the server:

```bash
cd /srv/car-accessories-nbo/backend && ./scripts/deploy.sh main
```

The script fetches the ref, rebuilds, restarts, waits for `/health`, and prints the command to roll back (the
previous commit). If the API doesn't come up healthy, it prints the last 80 log lines.

**Rollback:** `./scripts/deploy.sh <previous commit or tag>`. Migrations are additive by design. If a release
changed the schema destructively, restore the database backup taken before it instead.

### Deploying from GitHub (optional)

`.github/workflows/deploy.yml` runs CI, then SSHes into the server and runs `scripts/deploy.sh` for the branch or
tag you pick (Actions → Deploy → Run workflow). Set it up once:

1. On the server, create a deploy key for a user that can run Docker and owns the code folder:
   `ssh-keygen -t ed25519 -f deploy_key -N ''`, then append `deploy_key.pub` to that user's `~/.ssh/authorized_keys`.
2. In the repository settings, add **variables** `DEPLOY_HOST` (server IP or name) and `DEPLOY_USER`, and
   optionally `DEPLOY_PATH` (default `/srv/car-accessories-nbo/backend`).
3. Create an environment named **production** with secrets `DEPLOY_SSH_KEY` (contents of `deploy_key`) and
   `DEPLOY_KNOWN_HOSTS` (output of `ssh-keyscan -t ed25519 <server>`, so the host key is pinned). Add required
   reviewers to the environment if deploys should be approved.
4. Delete the local `deploy_key` file once it is saved as a secret.

---

## 3. Backups

```bash
./scripts/backup.sh          # → /var/backups/car-accessories-nbo/db-*.dump and uploads-*.tar.gz (kept 14 days)
sudo crontab -e              # daily at 02:45:
45 2 * * * /srv/car-accessories-nbo/backend/scripts/backup.sh >> /var/log/can-backup.log 2>&1
```

Copy backups off the server as well (DigitalOcean Spaces, or download them regularly): a backup on the same disk
doesn't survive losing the droplet.

**Restore the database** (stop the API first so nothing writes meanwhile):

```bash
docker compose stop api
docker compose exec -T postgres pg_restore -U can -d car_accessories_nbo --clean --if-exists < /var/backups/car-accessories-nbo/db-XXXX.dump
docker compose start api
```

**Restore images:** `docker compose exec -T api tar xzf - -C /app < /var/backups/car-accessories-nbo/uploads-XXXX.tar.gz`.

---

## 4. Checks after each deploy

- `https://api.caraccessoriesnbo.co.ke/health` → `"status":"ok","db":"ok"`.
- `https://api.caraccessoriesnbo.co.ke/api/docs` asks for an Admin or Super Admin email and password.
- Admin: sign in, reload (still signed in), upload a product image, open the dashboard.
- Storefront: home page loads; register, add to cart, check out; the order appears in the admin and the
  confirmation email arrives.

## 5. Operations

```bash
docker compose logs -f api                                 # live logs (JSON; method, path, status, time)
docker compose logs api | grep '"level":50'                # errors only
docker compose exec postgres psql -U can car_accessories_nbo
docker compose restart api
```

- **API keeps restarting:** `docker compose logs --tail=100 api`. `Invalid environment configuration` or `must be
https:// URLs` name the `.env` value to fix.
- **502 from Caddy:** the container is down (`docker compose ps`), or `API_PORT` doesn't match the Caddy block.
- **CORS errors in the browser:** `STOREFRONT_URL` / `ADMIN_URL` must match the frontend origins exactly.
- **Rate limits** are per visitor IP. If many shoppers share one carrier IP and hit limits, raise them in
  `src/config/constants.ts` (`RATE_LIMITS`). Server-side rendering is exempt via `INTERNAL_API_KEY`.
- Every response has an `x-request-id`; search the logs for it when someone reports an error.

## 6. Security checklist (production)

- [ ] `.env` is `chmod 600`, not in git, and every secret is unique and generated.
- [ ] Postgres and the API listen on `127.0.0.1` only; UFW allows 22, 80 and 443 only.
- [ ] SSH: key-only login (`PasswordAuthentication no`), unattended security upgrades enabled.
- [ ] The seeded admin password was changed and `SEED_ADMIN_PASSWORD` removed from `.env`.
- [ ] Each staff member has their own account with the narrowest role (Inventory Manager, Order Manager).
- [ ] Backups run daily and are copied off the server; a restore was tested once.
