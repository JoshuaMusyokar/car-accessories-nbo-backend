import {
  OpenAPIRegistry,
  OpenApiGeneratorV3,
  extendZodWithOpenApi,
  type RouteConfig,
} from '@asteasolutions/zod-to-openapi';
import { z, type ZodType } from 'zod';
import { APP_NAME } from '../config/constants.ts';
import { urls } from '../config/env.ts';
import type { UserRole } from '../generated/prisma/enums.ts';
import type { Access } from '../middleware/auth.ts';
import { logger } from './logger.ts';

extendZodWithOpenApi(z);

export const registry = new OpenAPIRegistry();

registry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
});

const errorSchema = registry.register(
  'Error',
  z
    .object({
      success: z.literal(false),
      error: z.object({
        code: z.enum([
          'VALIDATION_ERROR',
          'UNAUTHORIZED',
          'FORBIDDEN',
          'NOT_FOUND',
          'CONFLICT',
          'PAYLOAD_TOO_LARGE',
          'RATE_LIMITED',
          'INTERNAL_ERROR',
        ]),
        message: z.string(),
        /** Field errors, for VALIDATION_ERROR and some CONFLICTs. */
        details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
      }),
    })
    .openapi({ description: 'Every error uses this envelope.' }),
);

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: errorSchema } },
});

const ROLE_LABELS: Record<UserRole, string> = {
  SUPER_ADMIN: 'Super Admin',
  ADMIN: 'Admin',
  INVENTORY_MANAGER: 'Inventory Manager',
  ORDER_MANAGER: 'Order Manager',
  CUSTOMER: 'Customer',
};

function accessLine(access: Access | undefined): string {
  switch (access?.kind) {
    case 'staff':
      return `**Access:** staff (admin token): ${access.roles.map((r) => ROLE_LABELS[r]).join(', ')}.`;
    case 'shopper':
      return '**Access:** signed-in customer (storefront token).';
    case 'auth':
      return '**Access:** any signed-in user (storefront or admin token).';
    case 'optional':
      return '**Access:** guest, or signed-in customer when a token is sent.';
    default:
      return '**Access:** public.';
  }
}

/** One row per route, for tests that sweep every endpoint (auth, roles). */
export interface RouteEntry {
  method: HttpMethod;
  /** Express path, e.g. /api/v1/admin/products/:id */
  path: string;
  secured: boolean;
  access?: Access;
  validated: boolean;
}
export const routeTable: RouteEntry[] = [];
const registered = new Set<string>();

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

export interface RouteDoc {
  summary: string;
  description?: string;
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
  /** Multipart upload: field name and whether multiple files are accepted. */
  multipart?: { field: string; multiple?: boolean };
  /** Success status code (default 200). */
  status?: number;
  /** Non-JSON success content type (CSV, XLSX downloads). */
  produces?: string;
  /** Overrides the router default (e.g. a public area route that still needs a token). */
  secured?: boolean;
}

/** Only plain objects can be expressed as OpenAPI parameters. */
const asObject = (schema?: ZodType) =>
  schema instanceof z.ZodObject ? (schema as z.ZodObject) : undefined;

export function registerRoute(
  method: HttpMethod,
  path: string,
  tag: string,
  secured: boolean,
  doc: RouteDoc,
  extra: { access?: Access; rateLimited?: boolean } = {},
): void {
  // Each createApp() call (one per test app) registers the same routes again: keep the first.
  const key = `${method} ${path}`;
  if (registered.has(key)) return;
  registered.add(key);
  // The guard is the source of truth; the router/route flag only covers routes without one.
  const isSecured = extra.access ? extra.access.kind !== 'optional' : (doc.secured ?? secured);
  const validated = Boolean(doc.params || doc.query || doc.body || doc.multipart);
  routeTable.push({ method, path, secured: isSecured, access: extra.access, validated });
  const openapiPath = path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
  const request: NonNullable<RouteConfig['request']> = {};
  const params = asObject(doc.params);
  const query = asObject(doc.query);
  if (params) request.params = params;
  if (query) request.query = query;
  if (doc.body) {
    request.body = { content: { 'application/json': { schema: doc.body } } };
  } else if (doc.multipart) {
    const file = z.string().openapi({ type: 'string', format: 'binary' });
    request.body = {
      content: {
        'multipart/form-data': {
          schema: z.object({
            [doc.multipart.field]: doc.multipart.multiple ? z.array(file) : file,
          }),
        },
      },
    };
  }

  const status = doc.status ?? 200;
  const success =
    status === 204
      ? { description: 'No content' }
      : doc.produces
        ? {
            description: 'File download',
            content: { [doc.produces]: { schema: z.string().openapi({ format: 'binary' }) } },
          }
        : {
            description: 'Success envelope: { success: true, data, meta? }',
            content: {
              'application/json': {
                schema: z.object({ success: z.literal(true), data: z.unknown() }),
              },
            },
          };

  registry.registerPath({
    method,
    path: openapiPath,
    tags: [tag],
    summary: doc.summary,
    description: [doc.description, accessLine(extra.access)].filter(Boolean).join('\n\n'),
    security: isSecured ? [{ bearerAuth: [] }] : undefined,
    request: Object.keys(request).length ? request : undefined,
    responses: errorResponses(status, success, doc, extra),
  });
}

function errorResponses(
  status: number,
  success: object,
  doc: RouteDoc,
  extra: { access?: Access; rateLimited?: boolean },
) {
  const access = extra.access;
  const responses: Record<string, object> = { [status]: success };
  if (doc.params || doc.query || doc.body || doc.multipart) {
    responses[400] = errorResponse('VALIDATION_ERROR: see `error.details` for each field');
  }
  if (access && access.kind !== 'optional') {
    responses[401] = errorResponse('UNAUTHORIZED: missing, expired or wrong-app access token');
  }
  if (access?.kind === 'staff' && access.roles.length < Object.keys(ROLE_LABELS).length - 1) {
    responses[403] = errorResponse("FORBIDDEN: the staff member's role cannot do this");
  }
  if (doc.params) responses[404] = errorResponse('NOT_FOUND');
  if (doc.multipart) responses[413] = errorResponse('PAYLOAD_TOO_LARGE: file over the size limit');
  if (extra.rateLimited) responses[429] = errorResponse('RATE_LIMITED: try again later');
  responses.default = errorResponse('Any other error (409 CONFLICT, 500 INTERNAL_ERROR)');
  return responses;
}

let cached: ReturnType<OpenApiGeneratorV3['generateDocument']> | null = null;

export function getOpenApiDocument() {
  if (cached) return cached;
  try {
    cached = new OpenApiGeneratorV3(registry.definitions).generateDocument({
      openapi: '3.0.3',
      info: {
        title: `${APP_NAME} API`,
        version: '1.0.0',
        description:
          'E-commerce API for the storefront and the admin dashboard. Secured endpoints require a Bearer access token. ' +
          'Every response uses the envelope { success, data, meta? } or { success: false, error }. Prices are in KES.',
      },
      servers: [{ url: urls.api }],
    });
  } catch (err) {
    logger.error({ err }, 'Failed to generate OpenAPI document');
    throw err;
  }
  return cached;
}

/** Swagger UI from unpkg, pinned and checked with Subresource Integrity (a tampered CDN file is refused). */
export const swaggerHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${APP_NAME} API</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui.css" integrity="sha384-wxLW6kwyHktdDGr6Pv1zgm/VGJh99lfUbzSn6HNHBENZlCN7W602k9VkGdxuFvPn" crossorigin="anonymous" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui-bundle.js" integrity="sha384-wmyclcVGX/WhUkdkATwhaK1X1JtiNrr2EoYJ+diV3vj4v6OC5yCeSu+yW13SYJep" crossorigin="anonymous"></script>
  <script src="/api/docs/swagger-init.js"></script>
</body>
</html>`;

export const swaggerInitJs = `window.ui = SwaggerUIBundle({ url: '/api/docs/openapi.json', dom_id: '#swagger-ui', persistAuthorization: true });`;
