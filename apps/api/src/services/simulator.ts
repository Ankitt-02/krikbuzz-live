import { buildInningsScoreboard, getBucketForRuns, type BallRecord, type ExtraType, type MatchRecord, type WicketType } from '@krikbuzz/shared';
import * as repo from '../db/repository';
import { getEnv } from '../config/env';
import { generateBallCommentary, generateInningsSummary } from './aiService';
import type { MatchWebSocketHub } from '../ws/wsHub';

const TEAM_SQUADS: Record<string, { batters: string[]; bowlers: string[] }> = {
  'Mumbai Mavericks': {
    batters: [
      'R. Sharma', 'I. Kishan', 'S. Yadav', 'T. Varma', 'H. Pandya',
      'T. David', 'N. Wadhera', 'M. Nabi', 'G. Coetzee', 'J. Bumrah', 'P. Chawla',
    ],
    bowlers: ['J. Bumrah', 'G. Coetzee', 'H. Pandya', 'P. Chawla', 'M. Nabi'],
  },
  'Bengaluru Strikers': {
    batters: [
      'V. Kohli', 'F. du Plessis', 'W. Jacks', 'R. Patidar', 'G. Maxwell',
      'C. Green', 'D. Karthik', 'M. Lomror', 'M. Siraj', 'Y. Dayal', 'K. Sharma',
    ],
    bowlers: ['M. Siraj', 'Y. Dayal', 'C. Green', 'G. Maxwell', 'K. Sharma'],
  },
};

function getSquad(teamName: string): { batters: string[]; bowlers: string[] } {
  return TEAM_SQUADS[teamName] ?? TEAM_SQUADS['Mumbai Mavericks'];
}

interface DeliveryOutcome {
  runs: number;
  batterRuns: number;
  extraRuns: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  eventLabel: string;
}

interface ReconstructedState {
  battingTeam: string;
  bowlingTeam: string;
  striker: string;
  nonStriker: string;
  bowler: string;
  nextBatterIndex: number;
  legalBalls: number;
  totalRuns: number;
  wickets: number;
  overNumber: number;
  ballNumber: number;
}

function reconstructInningsState(
  inningsNumber: number,
  battingTeam: string,
  bowlingTeam: string,
  inningsBalls: BallRecord[]
): ReconstructedState {
  const battingSquad = getSquad(battingTeam).batters;
  const bowlingSquad = getSquad(bowlingTeam).bowlers;

  let striker = battingSquad[0];
  let nonStriker = battingSquad[1];
  let nextBatterIndex = 2;
  let legalBalls = 0;
  let totalRuns = 0;
  let wickets = 0;

  for (const ball of inningsBalls) {
    totalRuns += ball.runs;
    if (ball.is_legal) legalBalls += 1;

    if (ball.is_wicket) {
      wickets += 1;
      const dismissed = ball.dismissed_batter ?? ball.striker_name;
      if (nextBatterIndex < battingSquad.length) {
        const incoming = battingSquad[nextBatterIndex++];
        if (dismissed === striker) {
          striker = incoming;
        } else {
          nonStriker = incoming;
        }
      }
    } else if (ball.batter_runs % 2 === 1 || ((ball.extra_type === 'bye' || ball.extra_type === 'legbye') && ball.extra_runs % 2 === 1)) {
      [striker, nonStriker] = [nonStriker, striker];
    }

    // Strike rotates at end of every completed over
    if (ball.is_legal && legalBalls % 6 === 0) {
      [striker, nonStriker] = [nonStriker, striker];
    }
  }

  const overNumber = Math.floor(legalBalls / 6) + 1;
  const ballNumber = (legalBalls % 6);
  const bowlerIndex = (overNumber - 1 + (inningsNumber - 1)) % bowlingSquad.length;
  const bowler = bowlingSquad[bowlerIndex];

  return {
    battingTeam,
    bowlingTeam,
    striker,
    nonStriker,
    bowler,
    nextBatterIndex,
    legalBalls,
    totalRuns,
    wickets,
    overNumber,
    ballNumber,
  };
}

function sampleDelivery(overNumber: number, wickets: number): DeliveryOutcome {
  // Phase-weighted T20 probabilities: Powerplay (1-6), Middle (7-15), Death (16-20)
  const isPowerplay = overNumber <= 6;
  const isDeath = overNumber >= 16;
  const roll = Math.random();

  // Slightly higher wicket risk when swinging in death overs, slightly lower after 7 down
  const wicketProb = wickets >= 8 ? 0.035 : isDeath ? 0.07 : isPowerplay ? 0.05 : 0.045;
  const wideProb = 0.04;
  const noBallProb = 0.015;
  const legByeProb = 0.025;
  const sixProb = isDeath ? 0.11 : isPowerplay ? 0.075 : 0.055;
  const fourProb = isDeath ? 0.14 : isPowerplay ? 0.13 : 0.095;
  const twoProb = 0.09;
  const oneProb = isDeath ? 0.30 : 0.34;

  let cursor = wicketProb;
  if (roll < cursor) {
    const types: WicketType[] = ['caught', 'bowled', 'lbw', 'caught', 'run_out', 'stumped'];
    const wicketType = types[Math.floor(Math.random() * types.length)];
    return {
      runs: 0,
      batterRuns: 0,
      extraRuns: 0,
      extraType: 'none',
      isLegal: true,
      isWicket: true,
      wicketType,
      eventLabel: 'W',
    };
  }

  cursor += wideProb;
  if (roll < cursor) {
    const extra = Math.random() < 0.1 ? 2 : 1;
    return {
      runs: extra,
      batterRuns: 0,
      extraRuns: extra,
      extraType: 'wide',
      isLegal: false,
      isWicket: false,
      wicketType: null,
      eventLabel: extra > 1 ? `WD+${extra - 1}` : 'WD',
    };
  }

  cursor += noBallProb;
  if (roll < cursor) {
    const hit = Math.random() < 0.25 ? 4 : Math.random() < 0.4 ? 1 : 0;
    return {
      runs: 1 + hit,
      batterRuns: hit,
      extraRuns: 1,
      extraType: 'noball',
      isLegal: false,
      isWicket: false,
      wicketType: null,
      eventLabel: hit > 0 ? `NB+${hit}` : 'NB',
    };
  }

  cursor += legByeProb;
  if (roll < cursor) {
    const extra = Math.random() < 0.25 ? 2 : 1;
    const isBye = Math.random() < 0.3;
    return {
      runs: extra,
      batterRuns: 0,
      extraRuns: extra,
      extraType: isBye ? 'bye' : 'legbye',
      isLegal: true,
      isWicket: false,
      wicketType: null,
      eventLabel: isBye ? `${extra}B` : `${extra}LB`,
    };
  }

  cursor += sixProb;
  if (roll < cursor) {
    return {
      runs: 6,
      batterRuns: 6,
      extraRuns: 0,
      extraType: 'none',
      isLegal: true,
      isWicket: false,
      wicketType: null,
      eventLabel: '6',
    };
  }

  cursor += fourProb;
  if (roll < cursor) {
    return {
      runs: 4,
      batterRuns: 4,
      extraRuns: 0,
      extraType: 'none',
      isLegal: true,
      isWicket: false,
      wicketType: null,
      eventLabel: '4',
    };
  }

  cursor += twoProb;
  if (roll < cursor) {
    const three = Math.random() < 0.1;
    const r = three ? 3 : 2;
    return {
      runs: r,
      batterRuns: r,
      extraRuns: 0,
      extraType: 'none',
      isLegal: true,
      isWicket: false,
      wicketType: null,
      eventLabel: String(r),
    };
  }

  cursor += oneProb;
  if (roll < cursor) {
    return {
      runs: 1,
      batterRuns: 1,
      extraRuns: 0,
      extraType: 'none',
      isLegal: true,
      isWicket: false,
      wicketType: null,
      eventLabel: '1',
    };
  }

  return {
    runs: 0,
    batterRuns: 0,
    extraRuns: 0,
    extraType: 'none',
    isLegal: true,
    isWicket: false,
    wicketType: null,
    eventLabel: '0',
  };
}

export class MatchSimulator {
  private readonly wsHub: MatchWebSocketHub;
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly inFlight = new Set<string>();
  private readonly cooldownTicks = new Map<string, number>();

  constructor(wsHub: MatchWebSocketHub) {
    this.wsHub = wsHub;
  }

  public isRunning(matchId: string): boolean {
    return this.timers.has(matchId);
  }

  public async start(matchId: string, persistFlag = true): Promise<boolean> {
    if (this.timers.has(matchId)) {
      return false; // Prevent duplicate simulator loops on restart or repeated calls
    }

    if (persistFlag) {
      await repo.updateMatchSimulatorFlag(matchId, true);
    }

    const intervalMs = getEnv().SIMULATOR_INTERVAL_MS;
    // Run first tick shortly, then every intervalMs (<= 3000ms)
    const timer = setInterval(() => {
      void this.tick(matchId).catch((err) => {
        console.error(`[sim:${matchId}] tick failed:`, err instanceof Error ? err.message : err);
      });
    }, intervalMs);

    this.timers.set(matchId, timer);
    console.log(`[sim:${matchId}] started (interval=${intervalMs}ms)`);
    return true;
  }

  public async stop(matchId: string, persistFlag = true): Promise<void> {
    const timer = this.timers.get(matchId);
    if (timer) {
      clearInterval(timer);
      this.timers.delete(matchId);
    }
    this.cooldownTicks.delete(matchId);
    if (persistFlag) {
      await repo.updateMatchSimulatorFlag(matchId, false);
    }
    console.log(`[sim:${matchId}] stopped`);
  }

  public stopAll(): void {
    for (const timer of this.timers.values()) {
      clearInterval(timer);
    }
    this.timers.clear();
    this.cooldownTicks.clear();
  }

  public async resetCycle(matchId: string): Promise<MatchRecord> {
    const updated = await repo.startNewMatchCycle(matchId);
    this.wsHub.broadcastEvent(matchId, {
      type: 'cycle_reset',
      data: { match_id: matchId, cycle_number: updated.cycle_number },
    });
    return updated;
  }

  public async tick(matchId: string): Promise<BallRecord | null> {
    if (this.inFlight.has(matchId)) return null;
    this.inFlight.add(matchId);

    try {
      const match = await repo.getMatchById(matchId);
      if (!match) return null;

      // If match finished and it's a demo match, pause briefly then seamlessly loop forever
      if (match.status === 'completed') {
        if (!match.is_demo) return null;
        const remaining = (this.cooldownTicks.get(matchId) ?? 2) - 1;
        if (remaining > 0) {
          this.cooldownTicks.set(matchId, remaining);
          return null;
        }
        this.cooldownTicks.delete(matchId);
        await this.resetCycle(matchId);
        return null;
      }

      const [inningsList, cycleBalls] = await Promise.all([
        repo.getInningsForCycle(matchId, match.cycle_number),
        repo.getBallsForCycle(matchId, match.cycle_number),
      ]);

      const currentInningsNum = match.current_innings === 2 ? 2 : 1;
      const inningsMeta = inningsList.find((i) => i.innings_number === currentInningsNum);
      const firstInningsMeta = inningsList.find((i) => i.innings_number === 1);

      const battingTeam =
        inningsMeta?.batting_team ?? (currentInningsNum === 1 ? match.team_a : match.team_b);
      const bowlingTeam =
        inningsMeta?.bowling_team ?? (currentInningsNum === 1 ? match.team_b : match.team_a);

      const inningsBalls = cycleBalls.filter((b) => b.innings === currentInningsNum);
      const state = reconstructInningsState(currentInningsNum, battingTeam, bowlingTeam, inningsBalls);

      const outcome = sampleDelivery(state.overNumber, state.wickets);
      const newLegalBalls = state.legalBalls + (outcome.isLegal ? 1 : 0);
      const newTotalRuns = state.totalRuns + outcome.runs;
      const newWickets = state.wickets + (outcome.isWicket ? 1 : 0);
      const maxLegalBalls = match.overs_per_innings * 6;
      const ballNumber = outcome.isLegal ? ((newLegalBalls - 1) % 6) + 1 : state.ballNumber;

      const targetRuns = currentInningsNum === 2 ? (inningsMeta?.target_runs ?? (firstInningsMeta ? firstInningsMeta.total_runs + 1 : null)) : null;

      const chased = currentInningsNum === 2 && targetRuns !== null && newTotalRuns >= targetRuns;
      const allOut = newWickets >= 10;
      const oversDone = newLegalBalls >= maxLegalBalls;
      const inningsCompleted = chased || allOut || oversDone;
      const matchCompleted = currentInningsNum === 2 && inningsCompleted;

      let winnerText: string | null = null;
      if (matchCompleted && targetRuns !== null) {
        if (chased) {
          const wicketsLeft = Math.max(1, 10 - newWickets);
          winnerText = `${battingTeam} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
        } else if (newTotalRuns === targetRuns - 1) {
          winnerText = 'Match tied';
        } else {
          const runMargin = Math.max(1, (targetRuns - 1) - newTotalRuns);
          winnerText = `${bowlingTeam} won by ${runMargin} run${runMargin === 1 ? '' : 's'}`;
        }
      }

      const dismissedBatter = outcome.isWicket
        ? (outcome.wicketType === 'run_out' && Math.random() < 0.3 ? state.nonStriker : state.striker)
        : null;

      // 1. Persist ball atomically FIRST (assigns monotonic seq & scores completed over)
      const commitResult = await repo.commitBallAtomic({
        matchId,
        innings: currentInningsNum,
        overNumber: state.overNumber,
        ballNumber,
        runs: outcome.runs,
        batterRuns: outcome.batterRuns,
        extraRuns: outcome.extraRuns,
        extraType: outcome.extraType,
        isLegal: outcome.isLegal,
        isWicket: outcome.isWicket,
        wicketType: outcome.wicketType,
        dismissedBatter,
        strikerName: state.striker,
        nonStrikerName: state.nonStriker,
        bowlerName: state.bowler,
        battingTeam,
        bowlingTeam,
        eventLabel: outcome.eventLabel,
        inningsCompleted,
        matchCompleted,
        winnerText,
        nextTargetRuns: inningsCompleted && currentInningsNum === 1 ? newTotalRuns + 1 : null,
      });

      const committedBall = commitResult.ball;

      // 2. Broadcast ball immediately WITHOUT waiting for LLM commentary
      this.wsHub.broadcastBall(matchId, committedBall);

      // 3. Broadcast prediction scoring event if the over completed
      if (commitResult.overCompleted && commitResult.scoredPredictions.length > 0) {
        this.wsHub.broadcastEvent(matchId, {
          type: 'prediction_scored',
          data: {
            innings: currentInningsNum,
            over_number: state.overNumber,
            actual_runs: commitResult.overRuns,
            actual_bucket: getBucketForRuns(commitResult.overRuns),
            count: commitResult.scoredPredictions.length,
          },
        });
      }

      // 4. Generate AI commentary asynchronously (fire-and-forget, never blocks live feed)
      void this.populateCommentaryAsync(matchId, committedBall);

      // 5. Optional secondary feature: async 3-highlight innings summary when innings ends
      if (inningsCompleted) {
        const updatedBalls = [...inningsBalls, committedBall];
        const summaryScoreboard = buildInningsScoreboard(currentInningsNum, updatedBalls, match.overs_per_innings, inningsMeta);
        void this.populateSummaryAsync(matchId, match.cycle_number, currentInningsNum, summaryScoreboard);
      }

      return committedBall;
    } finally {
      this.inFlight.delete(matchId);
    }
  }

  private async populateCommentaryAsync(matchId: string, ball: BallRecord): Promise<void> {
    try {
      const commentary = await generateBallCommentary(ball);
      const saved = await repo.saveCommentary({
        matchId,
        ballId: ball.id,
        seq: ball.seq,
        text: commentary.text,
        provider: commentary.provider,
      });
      if (saved) {
        this.wsHub.broadcastEvent(matchId, {
          type: 'commentary',
          seq: ball.seq,
          data: {
            match_id: matchId,
            ball_id: ball.id,
            seq: ball.seq,
            text: saved.text,
            provider: saved.provider,
          },
        });
      }
    } catch (err) {
      console.warn(`[sim:${matchId}] async commentary skipped:`, err instanceof Error ? err.message : err);
    }
  }

  private async populateSummaryAsync(
    matchId: string,
    cycleNumber: number,
    inningsNumber: number,
    scoreboard: ReturnType<typeof buildInningsScoreboard>
  ): Promise<void> {
    try {
      const summary = await generateInningsSummary(scoreboard);
      await repo.updateInningsSummary(matchId, cycleNumber, inningsNumber, summary);
      this.wsHub.broadcastEvent(matchId, {
        type: 'summary',
        data: { innings_number: inningsNumber, summary },
      });
    } catch (err) {
      console.warn(`[sim:${matchId}] async innings summary skipped:`, err instanceof Error ? err.message : err);
    }
  }
}
