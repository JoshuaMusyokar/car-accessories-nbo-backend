import { APP_NAME, CURRENCY } from '../../config/constants.ts';
import { urls } from '../../config/env.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { ok } from '../../utils/response.ts';

export interface ApiInfo {
  name: string;
  version: string;
  currency: string;
  docs: string;
}

/** GET /api/v1: identifies the API so clients and uptime checks can confirm the base URL. */
export function systemRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/', tag: 'System' });
  r.get('/', { summary: 'API information' }, (_req, res) => {
    const info: ApiInfo = {
      name: `${APP_NAME} API`,
      version: 'v1',
      currency: CURRENCY,
      docs: `${urls.api}/api/docs`,
    };
    ok(res, info);
  });
  return r;
}
