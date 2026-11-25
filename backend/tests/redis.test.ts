import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/env.js', () => ({
  env: {
    NODE_ENV: 'test',
    REDIS_URL: 'redis://localhost:6379',
    REDIS_HOST: 'localhost',
    REDIS_PORT: 6379,
    REDIS_PASSWORD: '',
  },
}));

import { parseRedisUrlToBullMQOptions } from '../src/config/redis.js';

describe('Redis URL & TLS Configuration for BullMQ', () => {
  it('parses redis:// URLs with host, port, username, and password', () => {
    expect(parseRedisUrlToBullMQOptions('redis://default:testval@redis.railway.internal:6379')).toEqual({
      host: 'redis.railway.internal',
      port: 6379,
      username: 'default',
      password: 'testval',
      maxRetriesPerRequest: null,
    });
  });

  it('parses rediss:// URLs with TLS and database index', () => {
    expect(parseRedisUrlToBullMQOptions('rediss://:tlstest@redis.example.com:6380/2')).toEqual({
      host: 'redis.example.com',
      port: 6380,
      password: 'tlstest',
      db: 2,
      tls: {},
      maxRetriesPerRequest: null,
    });
  });

  it('falls back to REDIS_HOST, REDIS_PORT, and REDIS_PASSWORD when URL is empty', () => {
    expect(parseRedisUrlToBullMQOptions('', { host: '127.0.0.1', port: 6380, password: 'pw' })).toEqual({
      host: '127.0.0.1',
      port: 6380,
      password: 'pw',
      maxRetriesPerRequest: null,
    });
  });
});
