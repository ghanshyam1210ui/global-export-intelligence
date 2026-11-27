import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('Environment configuration defaults', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
    delete process.env.GEMINI_MODEL;
    process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test_db';
    vi.doMock('dotenv', () => ({
      default: { config: vi.fn() },
      config: vi.fn(),
    }));
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.doUnmock('dotenv');
  });

  it('defaults GEMINI_MODEL to gemini-3.5-flash-lite when unset', async () => {
    const { env } = await import('../src/config/env.js');
    expect(env.GEMINI_MODEL).toBe('gemini-3.5-flash-lite');
  });
});
