import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.ts';
import { ApiError, conflict } from '../utils/api-error.ts';
import { toApiError } from './error-handler.ts';

const prismaError = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError('db message that must not leak', {
    code,
    clientVersion: 'test',
    meta,
  });

describe('toApiError', () => {
  it('passes ApiErrors through unchanged', () => {
    const err = conflict('Already taken');
    expect(toApiError(err)).toBe(err);
  });

  it('maps Zod errors to VALIDATION_ERROR with field paths', () => {
    const parsed = z.object({ phone: z.string(), items: z.array(z.number()) }).safeParse({
      items: ['x'],
    });
    const err = toApiError(parsed.error);
    expect(err.status).toBe(400);
    expect(err.code).toBe('VALIDATION_ERROR');
    expect(err.details?.map((d) => d.path)).toEqual(['phone', 'items.0']);
  });

  it('maps a unique violation (P2002) to CONFLICT naming the field', () => {
    const err = toApiError(prismaError('P2002', { target: ['sku'] }));
    expect(err.status).toBe(409);
    expect(err.message).toBe('A record with this sku already exists');
    expect(err.details).toEqual([{ path: 'sku', message: 'Must be unique' }]);
  });

  it('reads the field from driver-adapter constraint metadata', () => {
    const fields = toApiError(
      prismaError('P2002', {
        driverAdapterError: { cause: { constraint: { fields: ['"email"'] } } },
      }),
    );
    expect(fields.message).toBe('A record with this email already exists');

    const index = toApiError(
      prismaError('P2002', {
        driverAdapterError: {
          cause: { constraint: { index: 'Product_slug_key' }, table: 'Product' },
        },
      }),
    );
    expect(index.message).toBe('A record with this slug already exists');
  });

  it('maps P2025 to NOT_FOUND and P2003 to CONFLICT', () => {
    expect(toApiError(prismaError('P2025')).status).toBe(404);
    expect(toApiError(prismaError('P2003')).status).toBe(409);
  });

  it('hides unknown errors behind INTERNAL_ERROR', () => {
    const err = toApiError(new Error('secret internals'));
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(500);
    expect(err.message).toBe('Something went wrong');
    expect(toApiError(prismaError('P9999')).status).toBe(500);
  });
});
