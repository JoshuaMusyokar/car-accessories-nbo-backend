export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

export const STATUS_BY_CODE: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
};

export interface ErrorDetail {
  path: string;
  message: string;
}

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: ErrorDetail[];

  constructor(code: ErrorCode, message: string, details?: ErrorDetail[]) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    this.details = details;
  }
}

export const badRequest = (message = 'Invalid request', details?: ErrorDetail[]) =>
  new ApiError('VALIDATION_ERROR', message, details);
export const unauthorized = (message = 'Authentication required') =>
  new ApiError('UNAUTHORIZED', message);
export const forbidden = (message = 'You do not have permission to do this') =>
  new ApiError('FORBIDDEN', message);
export const notFound = (what = 'Resource') => new ApiError('NOT_FOUND', `${what} not found`);
export const conflict = (message: string, details?: ErrorDetail[]) =>
  new ApiError('CONFLICT', message, details);
export const payloadTooLarge = (message = 'Payload too large') =>
  new ApiError('PAYLOAD_TOO_LARGE', message);
export const rateLimited = (message = 'Too many requests, please try again later') =>
  new ApiError('RATE_LIMITED', message);
