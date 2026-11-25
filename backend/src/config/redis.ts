import { Redis } from 'ioredis';
import { env } from './env.js';
import { logger } from '../utils/logger.js';

let redisClient: Redis | null = null;

export function getRedisConnection(): Redis {
  if (!redisClient) {
    redisClient = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      lazyConnect: true,
      retryStrategy(times) {
        if (times > 3) return null;
        return Math.min(times * 200, 2000);
      },
    });

    redisClient.on('error', (err) => {
      logger.warn({ err: err.message }, 'Redis connection warning');
    });
  }
  return redisClient;
}

export interface BullMQRedisOptions {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db?: number;
  tls?: Record<string, never>;
  maxRetriesPerRequest: null;
}

export function parseRedisUrlToBullMQOptions(
  redisUrl: string,
  fallback?: { host: string; port: number; password?: string },
): BullMQRedisOptions {
  const trimmed = redisUrl.trim();
  if (!trimmed) {
    return {
      host: fallback?.host || 'localhost',
      port: fallback?.port || 6379,
      password: fallback?.password || undefined,
      maxRetriesPerRequest: null,
    };
  }

  const url = new URL(trimmed);
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
    throw new Error(`Unsupported Redis URL protocol: ${url.protocol}`);
  }

  const dbPath = url.pathname.replace(/^\//, '');
  const parsedDb = dbPath.length > 0 ? Number(dbPath) : undefined;
  const db = parsedDb !== undefined && Number.isInteger(parsedDb) && parsedDb >= 0 ? parsedDb : undefined;

  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 6379,
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(db !== undefined ? { db } : {}),
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
    maxRetriesPerRequest: null,
  };
}

export function getBullMQConnectionOptions(): BullMQRedisOptions {
  const hasExplicitHostOverride =
    !process.env.REDIS_URL &&
    (env.REDIS_HOST !== 'localhost' || env.REDIS_PORT !== 6379 || Boolean(env.REDIS_PASSWORD));

  if (hasExplicitHostOverride) {
    return {
      host: env.REDIS_HOST,
      port: env.REDIS_PORT,
      password: env.REDIS_PASSWORD || undefined,
      maxRetriesPerRequest: null,
    };
  }

  return parseRedisUrlToBullMQOptions(env.REDIS_URL, {
    host: env.REDIS_HOST,
    port: env.REDIS_PORT,
    password: env.REDIS_PASSWORD || undefined,
  });
}

export async function checkRedisConnection(): Promise<{ ok: boolean; error?: string }> {
  try {
    const client = getRedisConnection();
    if (client.status === 'wait') {
      await client.connect();
    }
    const pong = await client.ping();
    return { ok: pong === 'PONG' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Redis connection failed' };
  }
}

export async function closeRedisConnection(): Promise<void> {
  if (redisClient) {
    try {
      await redisClient.quit();
    } catch {
      redisClient.disconnect();
    }
    redisClient = null;
  }
}
