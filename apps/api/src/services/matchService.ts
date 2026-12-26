import { buildMatchScoreboard, type BallRecord, type MatchScoreboard } from '@krikbuzz/shared';
import * as repo from '../db/repository';
import { getSummaryProvider } from './aiService';
import { AppError } from '../utils/errors';

function enrichSummaryProviders(scoreboard: MatchScoreboard): MatchScoreboard {
  return {
    ...scoreboard,
    innings: scoreboard.innings.map((inn) => ({
      ...inn,
      summaryProvider: inn.summary ? getSummaryProvider(scoreboard.match.id, scoreboard.match.cycle_number, inn.inningsNumber) : null,
    })),
    activeInnings: scoreboard.activeInnings
      ? {
          ...scoreboard.activeInnings,
          summaryProvider: scoreboard.activeInnings.summary
            ? getSummaryProvider(
                scoreboard.match.id,
                scoreboard.match.cycle_number,
                scoreboard.activeInnings.inningsNumber
              )
            : null,
        }
      : null,
  };
}

export async function getAllMatchSummaries(): Promise<MatchScoreboard[]> {
  const matches = await repo.listMatches();
  return Promise.all(
    matches.map(async (match) => {
      const [innings, balls] = await Promise.all([
        repo.getInningsForCycle(match.id, match.cycle_number),
        repo.getBallsForCycle(match.id, match.cycle_number),
      ]);
      return enrichSummaryProviders(buildMatchScoreboard(match, innings, balls));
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
  return enrichSummaryProviders(buildMatchScoreboard(match, innings, balls));
}

export async function getBallsAfterSeq(matchId: string, sinceSeq: number): Promise<BallRecord[]> {
  const match = await repo.getMatchById(matchId);
  if (!match) {
    throw new AppError(404, `Match "${matchId}" not found`, 'MATCH_NOT_FOUND');
  }
  return repo.getBallsSince(
    matchId,
    sinceSeq,
    sinceSeq === 0 ? { cycleNumber: match.cycle_number } : undefined
  );
}
