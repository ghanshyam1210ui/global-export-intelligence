import express from 'express';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { env } from './config/env.js';
import { checkDatabaseConnection } from './config/prisma.js';
import { checkRedisConnection } from './config/redis.js';
import { errorHandler } from './utils/errors.js';

import authRoutes from './routes/auth.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import buyersRoutes from './routes/buyers.routes.js';
import discoveryRoutes from './routes/discovery.routes.js';
import automationRoutes from './routes/automation.routes.js';
import campaignsRoutes from './routes/campaigns.routes.js';
import marketRoutes from './routes/market.routes.js';
import reportsRoutes from './routes/reports.routes.js';
import adminRoutes from './routes/admin.routes.js';

export function areDependenciesHealthy(
  database: { ok: boolean },
  redis: { ok: boolean },
): boolean {
  return database.ok && redis.ok;
}

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
      credentials: true,
    }),
  );
  app.use(compression());
  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  const allowedOrigins = new Set([
    ...env.CORS_ORIGIN.split(',').map((origin) => origin.trim()),
    new URL(env.BACKEND_PUBLIC_URL).origin,
  ]);
  app.use((req, res, next) => {
    const unsafeMethod = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const hasCookieSession = Boolean(req.cookies?.gei_token);
    const origin = req.get('origin');
    if (unsafeMethod && hasCookieSession && (!origin || !allowedOrigins.has(origin))) {
      res.status(403).json({
        success: false,
        error: { code: 'CSRF_ORIGIN_REJECTED', message: 'Request origin is not allowed.' },
      });
      return;
    }
    next();
  });

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 500,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  });

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 50,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  });

  app.use('/api', apiLimiter);
  app.use('/api/auth', authLimiter);

  app.get('/api/health', async (_req, res) => {
    const [database, redis] = await Promise.all([checkDatabaseConnection(), checkRedisConnection()]);
    const healthy = areDependenciesHealthy(database, redis);
    res.status(healthy ? 200 : 503).json({
      success: healthy,
      service: 'global-export-intelligence-backend',
      timestamp: new Date().toISOString(),
      // This endpoint is public; report dependency state without exposing internal error details.
      dependencies: {
        database: { ok: database.ok },
        redis: { ok: redis.ok },
      },
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/buyers', buyersRoutes);
  app.use('/api/discovery', discoveryRoutes);
  app.use('/api/automations', automationRoutes);
  app.use('/api/campaigns', campaignsRoutes);
  app.use('/api/market', marketRoutes);
  app.use('/api/reports', reportsRoutes);
  app.use('/api', adminRoutes);

  if (env.GEI_SERVE_FRONTEND === 'true') {
    const webRoot = fileURLToPath(new URL(
      env.GEI_FRONTEND_RELEASE === 'paper' ? '../../frontend/releases/paper/' : '../../frontend/dist/',
      import.meta.url,
    ));
    app.use(express.static(webRoot, { index: false }));
    app.get(/^(?!\/api(?:\/|$))[^.]*$/i, (_req, res) => {
      res.sendFile('index.html', { root: webRoot });
    });
  }

  app.use((_req, res) => {
    res.status(404).json({
      success: false,
      error: { code: 'NOT_FOUND', message: 'API route not found' },
    });
  });

  app.use(errorHandler);

  return app;
}
