import type { LeaderboardEntry, PredictionBucket, PredictionRecord } from '@krikbuzz/shared';
import * as repo from '../db/repository';
import { AppError } from '../utils/errors';

export async function createPrediction(input: {
  matchId: string;
  userId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
}): Promise<PredictionRecord> {
  return repo.submitPredictionAtomic(input);
}

export async function getUserPredictions(matchId: string, userId: string): Promise<PredictionRecord[]> {
  const match = await repo.getMatchById(matchId);
  if (!match) {
    throw new AppError(404, `Match "${matchId}" not found`, 'MATCH_NOT_FOUND');
  }
  return repo.getUserPredictionsForMatch(matchId, userId);
}

export async function getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
  const match = await repo.getMatchById(matchId);
  if (!match) {
    throw new AppError(404, `Match "${matchId}" not found`, 'MATCH_NOT_FOUND');
  }
  return repo.getMatchLeaderboard(matchId);
}
