import http from 'http';
import { createApp } from './app';
import { getEnv } from './config/env';
import * as repo from './db/repository';
import { bootstrapAdminIfConfigured } from './services/authService';
import { MatchSimulator } from './services/simulator';
import { createRedisPubSubAdapter } from './ws/pubsub';
import { MatchWebSocketHub } from './ws/wsHub';

async function main(): Promise<void> {
  const env = getEnv();

  const server = http.createServer();
  const pubsub = env.REDIS_URL ? createRedisPubSubAdapter(env.REDIS_URL) : undefined;
  if (pubsub) {
    console.log('[ws] Redis pub/sub adapter enabled for multi-instance fan-out');
  }
  const wsHub = new MatchWebSocketHub(server, undefined, { pubsub });
  const simulator = new MatchSimulator(wsHub);
  const app = createApp({ wsHub, simulator });

  server.on('request', app);

  // Start HTTP listener first so Render healthchecks pass immediately
  await new Promise<void>((resolve) => {
    server.listen(env.PORT, '0.0.0.0', () => {
      console.log(`[api] listening on port ${env.PORT} (${env.NODE_ENV})`);
      resolve();
    });
  });

  // Bootstrap admin account if env vars are supplied
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      await bootstrapAdminIfConfigured();
    } catch (err) {
      console.warn('[api] admin bootstrap skipped:', err instanceof Error ? err.message : err);
    }

    // Start the always-live demo simulator (idempotent guard prevents duplicate loops)
    if (env.SIMULATOR_ENABLED) {
      try {
        const demo = await repo.getMatchById('demo');
        if (demo && demo.simulator_enabled) {
          await simulator.start('demo', false);
        } else if (demo) {
          console.log('[api] demo match simulator is disabled in database flag');
        } else {
          console.warn('[api] demo match not found; run migrations to seed it');
        }
      } catch (err) {
        console.error('[api] failed to start demo simulator:', err instanceof Error ? err.message : err);
      }
    }
  } else {
    console.warn('[api] SUPABASE credentials missing; running without database simulator');
  }

  const shutdown = async (signal: string) => {
    console.log(`[api] ${signal} received, shutting down gracefully`);
    simulator.stopAll();
    await wsHub.close();
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 8000).unref();
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[api] fatal startup error:', err);
  process.exit(1);
});
