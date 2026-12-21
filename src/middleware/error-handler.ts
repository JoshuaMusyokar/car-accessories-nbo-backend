import type { ErrorRequestHandler } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { isProduction } from '../config/env.ts';
import { Prisma } from '../generated/prisma/client.ts';
import { logger } from '../lib/logger.ts';
import { ApiError, type ErrorDetail } from '../utils/api-error.ts';

function fromZod(err: ZodError): ApiError {
  const details: ErrorDetail[] = err.issues.map((i) => ({
    path: i.path.map(String).join('.'),
    message: i.message,
  }));
  return new ApiError('VALIDATION_ERROR', 'Invalid request', details);
}

function fromPrisma(err: Prisma.PrismaClientKnownRequestError): ApiError | null {
  switch (err.code) {
    case 'P2002': {
      const fields = uniqueFields(err.meta);
      return new ApiError(
        'CONFLICT',
        fields.length
          ? `A record with this ${fields.join(', ')} already exists`
          : 'Duplicate value',
        fields.map((f) => ({ path: f, message: 'Must be unique' })),
      );
    }
    case 'P2025':
      return new ApiError('NOT_FOUND', 'Resource not found');
    case 'P2003':
      return new ApiError('CONFLICT', 'Related record is missing or still in use');
    default:
      return null;
  }
}

/**
 * Field names of a unique violation. The classic engine reports meta.target;
 * driver adapters report the constraint (fields, or an index such as "Product_sku_key").
 */
function uniqueFields(meta: Record<string, unknown> | undefined): string[] {
  const target = meta?.target;
  if (Array.isArray(target)) return target.map(String);
  if (typeof target === 'string') return [target];
  const cause = (
    meta?.driverAdapterError as {
      cause?: { constraint?: { fields?: unknown; index?: unknown }; table?: unknown };
    }
  )?.cause;
  const fields = cause?.constraint?.fields;
  if (Array.isArray(fields)) return fields.map((f) => String(f).replace(/"/g, ''));
  const index = cause?.constraint?.index;
  if (typeof index === 'string') {
    const table = typeof cause?.table === 'string' ? cause.table : '';
    return [index.replace(new RegExp(`^${table}_`), '').replace(/_key$/, '')];
  }
  return [];
}

function fromMulter(err: multer.MulterError): ApiError {
  if (err.code === 'LIMIT_FILE_SIZE') return new ApiError('PAYLOAD_TOO_LARGE', 'File is too large');
  if (err.code === 'LIMIT_FILE_COUNT') return new ApiError('VALIDATION_ERROR', 'Too many files');
  if (err.code === 'LIMIT_UNEXPECTED_FILE') {
    return new ApiError('VALIDATION_ERROR', `Unexpected file field '${err.field ?? ''}'`);
  }
  return new ApiError('VALIDATION_ERROR', err.message);
}

/** Turns anything thrown into the API's error shape. Unknown errors become a generic 500. */
export function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  if (err instanceof ZodError) return fromZod(err);
  if (err instanceof multer.MulterError) return fromMulter(err);
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    const mapped = fromPrisma(err);
    if (mapped) return mapped;
  }
  const e = err as { type?: string; status?: number };
  if (e?.type === 'entity.too.large')
    return new ApiError('PAYLOAD_TOO_LARGE', 'Request body is too large');
  if (e?.type === 'entity.parse.failed')
    return new ApiError('VALIDATION_ERROR', 'Malformed JSON body');
  if (e?.status === 404) return new ApiError('NOT_FOUND', 'Not found');
  // Other client errors from Express and body-parser (bad charset or encoding, malformed URL).
  if (typeof e?.status === 'number' && e.status >= 400 && e.status < 500) {
    return new ApiError('VALIDATION_ERROR', 'Invalid request');
  }
  return new ApiError('INTERNAL_ERROR', 'Something went wrong');
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const apiError = toApiError(err);
  if (apiError.status >= 500) {
    (req.log ?? logger).error({ err }, 'Unhandled error');
  } else {
    (req.log ?? logger).debug({ code: apiError.code, message: apiError.message }, 'Request failed');
  }
  if (res.headersSent) return;

  // Outside production a 500 shows the real message to speed up debugging;
  // production never leaks internal or database messages.
  const message =
    apiError.status >= 500 && !isProduction && err instanceof Error
      ? err.message
      : apiError.message;
  res.status(apiError.status).json({
    success: false,
    error: {
      code: apiError.code,
      message,
      ...(apiError.details?.length ? { details: apiError.details } : {}),
    },
  });
};
