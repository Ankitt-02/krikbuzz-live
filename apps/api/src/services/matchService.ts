import { buildMatchScoreboard, type BallRecord, type MatchScoreboard } from '@krikbuzz/shared';
import * as repo from '../db/repository';
import { AppError } from '../utils/errors';

export async function getAllMatchSummaries(): Promise<MatchScoreboard[]> {
  const matches = await repo.listMatches();
  return Promise.all(
    matches.map(async (match) => {
      const [innings, balls] = await Promise.all([
        repo.getInningsForCycle(match.id, match.cycle_number),
        repo.getBallsForCycle(match.id, match.cycle_number),
      ]);
      return buildMatchScoreboard(match, innings, balls);
    })
  );
}

export async function getMatchScoreboardById(matchId: string): Promise<MatchScoreboard> {
  const match = await repo.getMatchById(matchId);
  if (!match) {
    throw new AppError(404, `Match "${matchId}" not found`, 'MATCH_NOT_FOUND');
  }
  const [innings, balls] = await Promise.all([
    repo.getInningsForCycle(match.id, match.cycle_number),
    repo.getBallsForCycle(match.id, match.cycle_number),
  ]);
  return buildMatchScoreboard(match, innings, balls);
}

export async function getBallsAfterSeq(matchId: string, sinceSeq: number): Promise<BallRecord[]> {
  const match = await repo.getMatchById(matchId);
  if (!match) {
    throw new AppError(404, `Match "${matchId}" not found`, 'MATCH_NOT_FOUND');
  }
  return repo.getBallsSince(matchId, sinceSeq);
}
