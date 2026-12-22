import { pino } from 'pino';
import { env, isProduction, isTest } from '../config/env.ts';

export const logger = pino({
  level: env.LOG_LEVEL ?? (isTest ? 'silent' : isProduction ? 'info' : 'debug'),
  base: { service: 'car-accessories-nbo-api' },
  timestamp: pino.stdTimeFunctions.isoTime,
  // Never write secrets to the logs, even if a handler logs an object carelessly.
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-internal-key"]',
      'res.headers["set-cookie"]',
      '*.password',
      '*.passwordHash',
      '*.currentPassword',
      '*.newPassword',
      '*.accessToken',
      '*.refreshToken',
      '*.token',
      '*.secret',
    ],
    censor: '[redacted]',
  },
  transport:
    !isProduction && !isTest
      ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:HH:MM:ss' } }
      : undefined,
});
