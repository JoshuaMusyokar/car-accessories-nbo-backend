# Car Accessories NBO — Backend (rules for Claude Code sessions)

E-commerce API for Car Accessories NBO (Nairobi, Kenya): catalogue, cart, checkout, orders, delivery,
reviews, admin and reports. Consumers: `car-accessories-nbo-storefront` (Next.js, mobile-first) and
`car-accessories-nbo-admin` (React + Vite).

**The design is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): stack, modules, route map, roles, database schema
and the phased roadmap with progress checkboxes. Read it before starting work, and tick items off as they land.**

## Rules

- Work phase by phase as in the roadmap. Do not start frontend work in this repo.
- Module layout: `*.routes.ts` (paths + Zod schemas via `createApiRouter`), `*.controller.ts` (HTTP only),
  `*.service.ts` (logic + Prisma, no `req`/`res`), `*.schema.ts`, `*.mapper.ts` (DB → DTO), `*.test.ts`.
- Controllers never touch Prisma. Mappers decide what is exposed: public DTOs never include cost prices,
  admin notes, audit data or other customers' data.
- Every endpoint: Zod validation (`.strict()` on writes), the response envelope, error mapping, role/ownership
  checks, and at least one test, including failure cases.
- Multi-row writes (orders, stock, coupons) run in one `prisma.$transaction`. Stock never goes negative; stock is
  returned once.
- **No payment integration** of any kind (no M-Pesa, no provider, no Payment table). Staff mark orders paid in the
  admin; the storefront only shows the `paymentInstructions` text from settings.
- Money: KES, `Decimal(12,2)` in the DB, integer-cent arithmetic in code.
- Secrets only from environment variables; never in code, responses or logs.
- Change `prisma/schema.prisma` only as described in the architecture doc or when asked; migrations are reviewed SQL.
- Keep dependencies minimal: add one only in the phase that needs it and say why.
- Mobile first: lean list DTOs, image sizes for `srcset`, idempotent checkout, phone-number login.
- Before calling a step done: `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test` all pass.
