import {
  OpenAPIRegistry,
  OpenApiGeneratorV3,
  extendZodWithOpenApi,
  type RouteConfig,
} from '@asteasolutions/zod-to-openapi';
import { z, type ZodType } from 'zod';
import { APP_NAME } from '../config/constants.ts';
import { urls } from '../config/env.ts';
import { logger } from './logger.ts';

extendZodWithOpenApi(z);

export const registry = new OpenAPIRegistry();

registry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
});

const errorSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  }),
});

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
): void {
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
    description: doc.description,
    security: (doc.secured ?? secured) ? [{ bearerAuth: [] }] : undefined,
    request: Object.keys(request).length ? request : undefined,
    responses: {
      [status]: success,
      default: {
        description: 'Error envelope',
        content: { 'application/json': { schema: errorSchema } },
      },
    },
  });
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

export const swaggerHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${APP_NAME} API</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui-bundle.js" crossorigin></script>
  <script src="/api/docs/swagger-init.js"></script>
</body>
</html>`;

export const swaggerInitJs = `window.ui = SwaggerUIBundle({ url: '/api/docs/openapi.json', dom_id: '#swagger-ui', persistAuthorization: true });`;
