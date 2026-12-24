import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { getAllowedOrigins } from './config/env';
import { errorHandler } from './middleware/errorHandler';
import { createAuthRouter } from './routes/authRoutes';
import { createMatchRouter, type MatchRouterDeps } from './routes/matchRoutes';

export function createApp(deps: MatchRouterDeps = {}): express.Express {
  const app = express();
  const allowedOrigins = getAllowedOrigins();

  app.set('trust proxy', 1);
  app.use(helmet({ crossOriginResourcePolicy: false }));
  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow server-to-server / curl / healthchecks without Origin header
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        // Allow Vercel preview deployments when wildcard suffix configured
        const matched = allowedOrigins.some((allowed) => {
          if (allowed.startsWith('*.')) {
            return origin.endsWith(allowed.slice(1));
          }
          return false;
        });
        if (matched) return callback(null, true);
        return callback(new Error(`Origin ${origin} not allowed by CORS`));
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.use('/api/auth', createAuthRouter());
  app.use('/api/matches', createMatchRouter(deps));

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use(errorHandler);
  return app;
}
