import type { RequestHandler } from 'express';
import { ApiError } from '../utils/api-error.ts';

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new ApiError('NOT_FOUND', `Route ${req.method} ${req.path} not found`));
};
