import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import { closeRedisConnection } from './config/redis.js';
import { closeAutomationQueue, initAutomationQueue } from './services/automation.service.js';
import { logger } from './utils/logger.js';

const app = createApp();

async function bootstrap() {
  await initAutomationQueue();

  const server = app.listen(env.PORT, '0.0.0.0', () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'Global Export Intelligence backend listening');
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down gracefully...');
    server.close(async () => {
      await closeAutomationQueue();
      await closeRedisConnection();
      await prisma.$disconnect();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  logger.error({ err }, 'Failed to start backend server');
  process.exit(1);
});
