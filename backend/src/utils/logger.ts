import pino from 'pino';
import { env } from '../config/env.js';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : env.NODE_ENV === 'production' ? 'info' : 'debug',
  redact: {
    paths: ['req.headers.authorization', 'password', 'passwordHash', 'token', 'accessToken', 'refreshToken', 'apiKey'],
    censor: '[REDACTED]',
  },
});
