import { Router } from 'express';
import {
  askMatchSchema,
  createChatSchema,
  createPredictionSchema,
  simulateActionSchema,
} from '@krikbuzz/shared';
import { optionalAuth, requireAuth, requireRole } from '../middleware/auth';
import * as matchService from '../services/matchService';
import * as predictionService from '../services/predictionService';
import * as chatService from '../services/chatService';
import * as askService from '../services/askService';
import * as repo from '../db/repository';
import type { MatchSimulator } from '../services/simulator';
import type { MatchWebSocketHub } from '../ws/wsHub';
import { AppError, asyncHandler } from '../utils/errors';

export interface MatchRouterDeps {
  wsHub?: MatchWebSocketHub;
  simulator?: MatchSimulator;
}

export function createMatchRouter(deps: MatchRouterDeps = {}): Router {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const matches = await matchService.getAllMatchSummaries();
      res.status(200).json({ matches });
    })
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const matchId = String(req.params.id);
      const scoreboard = await matchService.getMatchScoreboardById(matchId);
      res.status(200).json(scoreboard);
    })
  );

  router.get(
    '/:id/balls',
    asyncHandler(async (req, res) => {
      const matchId = String(req.params.id);
      const sinceRaw = req.query.since;
      let sinceSeq = 0;

      if (sinceRaw !== undefined && sinceRaw !== '') {
        const parsed = Number(sinceRaw);
        if (!Number.isInteger(parsed) || parsed < 0) {
          throw new AppError(400, 'since query parameter must be a non-negative integer', 'INVALID_SINCE');
        }
        sinceSeq = parsed;
      }

      const balls = await matchService.getBallsAfterSeq(matchId, sinceSeq);
      res.status(200).json({ balls });
    })
  );

  router.post(
    '/:id/predictions',
    requireAuth,
    asyncHandler(async (req, res) => {
      const matchId = String(req.params.id);
      const parsed = createPredictionSchema.parse(req.body);
      const prediction = await predictionService.createPrediction({
        matchId,
        userId: req.user!.id,
        innings: parsed.innings,
        over: parsed.over,
        bucket: parsed.bucket,
      });
      res.status(201).json({ prediction });
    })
  );

  router.get(
    '/:id/predictions/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      const matchId = String(req.params.id);
      const predictions = await predictionService.getUserPredictions(matchId, req.user!.id);
      res.status(200).json({ predictions });
    })
  );

  router.get(
    '/:id/leaderboard',
    asyncHandler(async (req, res) => {
      const matchId = String(req.params.id);
      const leaderboard = await predictionService.getLeaderboard(matchId);
      res.status(200).json({ leaderboard });
    })
  );

  router.get(
    '/:id/chat',
    asyncHandler(async (req, res) => {
      const matchId = String(req.params.id);
      const messages = await chatService.getRecentChat(matchId);
      res.status(200).json({ messages });
    })
  );

  router.post(
    '/:id/chat',
    requireAuth,
    asyncHandler(async (req, res) => {
      const matchId = String(req.params.id);
      const parsed = createChatSchema.parse(req.body);
      const message = await chatService.postChatMessage(
        {
          matchId,
          userId: req.user!.id,
          userName: req.user!.name,
          text: parsed.text,
        },
        deps.wsHub
      );
      res.status(201).json({ message });
    })
  );

  router.post(
    '/:id/ask',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const matchId = String(req.params.id);
      const parsed = askMatchSchema.parse(req.body);
      const rateKey = askService.buildAskRateLimitKey({
        userId: req.user?.id,
        ip: req.ip || req.socket.remoteAddress || 'unknown',
      });
      const limit = askService.checkAskRateLimit(rateKey);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSeconds));
        throw new AppError(
          429,
          `Rate limit exceeded: max ${askService.ASK_RATE_LIMIT_MAX} questions per ${askService.ASK_RATE_LIMIT_WINDOW_MS / 1000} seconds. Try again in ${limit.retryAfterSeconds}s.`,
          'RATE_LIMITED'
        );
      }
      const result = await askService.askMatch(matchId, parsed.question);
      res.status(200).json(result);
    })
  );

  router.post(
    '/:id/simulate',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const matchId = String(req.params.id);
      const match = await repo.getMatchById(matchId);
      if (!match) {
        throw new AppError(404, `Match "${matchId}" not found`, 'MATCH_NOT_FOUND');
      }

      if (!deps.simulator) {
        throw new AppError(503, 'Simulator service is unavailable', 'SIMULATOR_UNAVAILABLE');
      }

      const parsed = simulateActionSchema.parse(req.body);
      const action = parsed?.action ?? 'step';

      if (action === 'start') {
        const started = await deps.simulator.start(matchId, true);
        res.status(200).json({ status: 'running', started, matchId });
        return;
      }

      if (action === 'stop') {
        await deps.simulator.stop(matchId, true);
        res.status(200).json({ status: 'stopped', matchId });
        return;
      }

      if (action === 'reset') {
        const updated = await deps.simulator.resetCycle(matchId);
        res.status(200).json({ status: 'reset', match: updated });
        return;
      }

      const ball = await deps.simulator.tick(matchId);
      res.status(200).json({
        status: 'stepped',
        running: deps.simulator.isRunning(matchId),
        ball,
      });
    })
  );

  return router;
}
