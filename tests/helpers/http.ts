import type { Express } from 'express';
import { createApp, type AppOptions } from '../../src/app.ts';

export function makeApp(options: AppOptions = {}): Express {
  return createApp(options);
}
