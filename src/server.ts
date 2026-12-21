import type { Socket } from 'node:net';
import { createApp } from './app.ts';
import { APP_NAME } from './config/constants.ts';
import { env, isProduction } from './config/env.ts';
import { logger } from './lib/logger.ts';
import { prisma } from './lib/prisma.ts';
import { pruneExpiredAuthData } from './modules/auth/session.service.ts';
import { pruneExpiredCarts } from './modules/cart/cart.service.ts';
import { pruneOldNotifications } from './modules/notifications/notifications.service.ts';

const SHUTDOWN_TIMEOUT_MS = 15_000;
const DAY_MS = 86_400_000;

/** Daily housekeeping: expired auth data, guest carts and old read notifications. Failures are logged, never fatal. */
function housekeeping() {
  pruneExpiredAuthData()
    .then((removed) => logger.info(removed, 'Pruned expired auth data'))
    .catch((err: unknown) => logger.error({ err }, 'Pruning auth data failed'));
  pruneExpiredCarts()
    .then((carts) => logger.info({ carts }, 'Pruned expired guest carts'))
    .catch((err: unknown) => logger.error({ err }, 'Pruning guest carts failed'));
  pruneOldNotifications()
    .then((notifications) => logger.info({ notifications }, 'Pruned old read notifications'))
    .catch((err: unknown) => logger.error({ err }, 'Pruning notifications failed'));
}

async function main() {
  await prisma.$connect();
  if (isProduction && !env.SMTP_HOST) {
    logger.warn('SMTP_HOST is not set: no emails will be sent (orders, password resets, alerts).');
  }
  housekeeping();
  const pruneTimer = setInterval(housekeeping, DAY_MS);
  pruneTimer.unref();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, `${APP_NAME} API listening`);
  });
  // Longer than the reverse proxy's upstream keep-alive, so it never reuses a closed socket.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  const sockets = new Set<Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down: no longer accepting connections');

    const force = setTimeout(() => {
      logger.error({ open: sockets.size }, 'Graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    force.unref();

    // Stop accepting connections and close idle keep-alive sockets, so
    // server.close resolves once in-flight requests have finished.
    clearInterval(pruneTimer);
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeIdleConnections();
    await closed;
    await prisma.$disconnect();
    logger.info('Shutdown complete');
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) =>
    logger.error({ err: reason }, 'Unhandled promise rejection'),
  );
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'Failed to start');
  process.exit(1);
});
