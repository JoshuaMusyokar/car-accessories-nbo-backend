import type { RequestHandler } from 'express';
import { CACHE_HEADERS } from '../config/constants.ts';

export const publicCache: RequestHandler = (req, res, next) => {
  res.setHeader(
    'Cache-Control',
    req.method === 'GET' || req.method === 'HEAD' ? CACHE_HEADERS.public : CACHE_HEADERS.private,
  );
  next();
};

export const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', CACHE_HEADERS.private);
  next();
};
