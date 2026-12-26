import type {
  BallRecord,
  BatterStats,
  BowlerStats,
  InningsScoreboard,
  MatchScoreboard,
} from '@krikbuzz/shared';
import { SlidingWindowRateLimiter } from '../middleware/rateLimiter';
import { phraseGroundedAnswer, type AskGroundingContext } from './aiService';
import * as matchService from './matchService';

export const UNSUPPORTED_MESSAGE = 'The current match data cannot answer that question.';

export const ASK_RATE_LIMIT_MAX = 15;
export const ASK_RATE_LIMIT_WINDOW_MS = 60_000;

export const askRateLimiter = new SlidingWindowRateLimiter(
  ASK_RATE_LIMIT_MAX,
  ASK_RATE_LIMIT_WINDOW_MS
);

export function buildAskRateLimitKey(params: { userId?: string; ip?: string }): string {
  if (params.userId) {
    return `user:${params.userId}`;
  }
  const safeIp = (params.ip ?? 'unknown').trim() || 'unknown';
  return `ip:${safeIp}`;
}

export function checkAskRateLimit(
  key: string,
  now = Date.now()
): { allowed: boolean; retryAfterSeconds: number } {
  askRateLimiter.prune(now);
  return askRateLimiter.check(key, now);
}

export interface GroundedAnswerPlan {
  facts: Record<string, unknown>;
  deterministicAnswer: string;
  useLlm: boolean;
  groundingContext: AskGroundingContext;
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

export type EntityResolution<T extends { name: string }> =
  | { status: 'matched'; player: T }
  | { status: 'ambiguous'; query: string; candidates: string[] }
  | { status: 'none' };

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Resolves a player reference against known match players without arbitrary first-match surname guessing.
 * Prefers exact full-name matching, then allows unambiguous surname matching; flags shared surnames.
 */
export function resolveMentionedPlayer<T extends { name: string }>(
  question: string,
  targetPlayers: T[],
  allMatchNames: string[] = targetPlayers.map((p) => p.name)
): EntityResolution<T> {
  const q = normalize(question);

  // Deduplicate match players by normalized full name
  const uniqueMatchNames = new Map<string, string>();
  for (const name of allMatchNames) {
    const norm = normalize(name);
    if (norm) uniqueMatchNames.set(norm, name);
  }

  // 1. Exact full-name matches
  const fullMatches: T[] = [];
  const seenFull = new Set<string>();
  for (const player of targetPlayers) {
    const full = normalize(player.name);
    if (!full || seenFull.has(full)) continue;
    if (new RegExp(`\\b${escapeRegex(full)}\\b`).test(q)) {
      seenFull.add(full);
      fullMatches.push(player);
    }
  }
  if (fullMatches.length === 1) {
    return { status: 'matched', player: fullMatches[0] };
  }
  if (fullMatches.length > 1) {
    return {
      status: 'ambiguous',
      query: question,
      candidates: fullMatches.map((p) => p.name),
    };
  }

  // 2. Surname matching (last token, length >= 3) checked across ALL match players to catch cross-role ambiguity
  const matchedSurnames = new Set<string>();
  for (const [normFull] of uniqueMatchNames.entries()) {
    const parts = normFull.split(' ');
    const surname = parts[parts.length - 1];
    if (surname && surname.length >= 3 && new RegExp(`\\b${escapeRegex(surname)}\\b`).test(q)) {
      matchedSurnames.add(surname);
    }
  }

  if (matchedSurnames.size === 0) {
    return { status: 'none' };
  }

  const surname = [...matchedSurnames][0];
  const allMatchingNames: string[] = [];
  for (const [normFull, displayName] of uniqueMatchNames.entries()) {
    const parts = normFull.split(' ');
    if (parts[parts.length - 1] === surname) {
      allMatchingNames.push(displayName);
    }
  }

  if (allMatchingNames.length > 1) {
    return {
      status: 'ambiguous',
      query: surname,
      candidates: allMatchingNames.sort(),
    };
  }

  const targetMatch = targetPlayers.find((p) => {
    const parts = normalize(p.name).split(' ');
    return parts[parts.length - 1] === surname;
  });

  if (targetMatch) {
    return { status: 'matched', player: targetMatch };
  }

  return { status: 'none' };
}

function formatPreviousBall(ball: BallRecord): string {
  const overLabel = `${ball.over_number - 1}.${ball.ball_number}`;
  if (ball.is_wicket) {
    const how =
      ball.wicket_type === 'run_out'
        ? 'run out'
        : `${ball.wicket_type ?? 'out'} by ${ball.bowler_name}`;
    return `On the previous delivery (${overLabel}), WICKET! ${ball.dismissed_batter ?? ball.striker_name} was ${how}.`;
  }
  if (ball.extra_type !== 'none') {
    return `On the previous delivery (${overLabel}), ${ball.bowler_name} conceded ${pluralize(ball.runs, 'run')} (${ball.extra_type}) to ${ball.striker_name}.`;
  }
  return `On the previous delivery (${overLabel}), ${ball.striker_name} scored ${pluralize(ball.batter_runs, 'run')} off ${ball.bowler_name}.`;
}

function formatInningsScores(innings: InningsScoreboard[]): string {
  return innings
    .map((inn) => `${inn.battingTeam} ${inn.totalRuns}/${inn.wickets} (${inn.overs})`)
    .join(' vs ');
}

function buildGroundingContext(scoreboard: MatchScoreboard): AskGroundingContext {
  const knownPlayers = Array.from(
    new Set([
      ...scoreboard.innings.flatMap((i) => i.batters.map((b) => b.name)),
      ...scoreboard.innings.flatMap((i) => i.bowlers.map((b) => b.name)),
    ])
  );
  const knownTeams = Array.from(
    new Set([
      scoreboard.match.team_a,
      scoreboard.match.team_b,
      scoreboard.match.team_a_short,
      scoreboard.match.team_b_short,
    ])
  );
  return {
    knownPlayers,
    knownTeams,
    matchStatus: scoreboard.match.status,
    winnerText: scoreboard.match.winner_text,
  };
}

function formatAmbiguousAnswer(query: string, candidates: string[]): string {
  return `Multiple players match "${query}": ${candidates.join(', ')}. Please specify the full name.`;
}

export function buildAnswerPlan(question: string, scoreboard: MatchScoreboard): GroundedAnswerPlan {
  const q = normalize(question);
  const active = scoreboard.activeInnings;
  const allBatters: BatterStats[] = scoreboard.innings.flatMap((i) => i.batters);
  const allBowlers: BowlerStats[] = scoreboard.innings.flatMap((i) => i.bowlers);
  const groundingContext = buildGroundingContext(scoreboard);
  const baseFacts = {
    matchId: scoreboard.match.id,
    matchStatus: scoreboard.match.status,
    teamA: scoreboard.match.team_a,
    teamB: scoreboard.match.team_b,
  };

  // Refuse external, historical, or unsupported questions before matching in-match intents
  if (
    /\b(world cup|ipl|psl|bbl|cpl|ashes|champions trophy|asia cup|olympics|career|all[- ]time|last year|yesterday|tomorrow|next year|19\d\d|20\d\d|weather|forecast|pitch report|toss|captain|coach|umpire|ticket|prize money|odds|betting|win probability)\b/.test(
      q
    )
  ) {
    return {
      facts: { ...baseFacts },
      deterministicAnswer: UNSUPPORTED_MESSAGE,
      useLlm: false,
      groundingContext,
    };
  }

  // 0. Match result / winner intent (works even when match is completed or innings break)
  if (
    /\b(who won|which team won|winner|match result|final result|was (?:it|the match) (?:a )?tied?|is (?:it|the match) (?:a )?tied?|did .+ win)\b/.test(
      q
    )
  ) {
    const scoreSummary = formatInningsScores(scoreboard.innings);
    if (scoreboard.match.status !== 'completed') {
      const statusPhrase =
        scoreboard.match.status === 'innings_break'
          ? 'at the innings break'
          : 'still in progress';
      return {
        facts: {
          ...baseFacts,
          scores: scoreSummary || null,
        },
        deterministicAnswer: `The match is ${statusPhrase}, so there is no final result yet.`,
        useLlm: false,
        groundingContext,
      };
    }

    const winnerText = scoreboard.match.winner_text?.trim();
    if (!winnerText) {
      return {
        facts: { ...baseFacts },
        deterministicAnswer: UNSUPPORTED_MESSAGE,
        useLlm: false,
        groundingContext,
      };
    }

    const isTie = /\btied?\b/i.test(winnerText);
    const answer = isTie
      ? `The match ended in a tie${scoreSummary ? ` (${scoreSummary})` : ''}.`
      : `${winnerText}${scoreSummary ? ` (${scoreSummary})` : ''}.`;

    return {
      facts: {
        ...baseFacts,
        winnerText,
        scores: scoreSummary || null,
        isTie,
      },
      deterministicAnswer: answer,
      useLlm: false,
      groundingContext,
    };
  }

  if (!active || scoreboard.recentBalls.length === 0) {
    return {
      facts: { ...baseFacts, ballsBowled: 0 },
      deterministicAnswer: UNSUPPORTED_MESSAGE,
      useLlm: false,
      groundingContext,
    };
  }

  // 1. Specific batter runs question (unambiguous entity resolution)
  const isBattingQuery = /\b(run|runs|score|scored|batting|strike|six|sixes|four|fours|ball|balls|out)\b/.test(q);
  if (isBattingQuery) {
    const resolved = resolveMentionedPlayer(question, allBatters, groundingContext.knownPlayers);
    if (resolved.status === 'ambiguous') {
      return {
        facts: { ...baseFacts, candidates: resolved.candidates },
        deterministicAnswer: formatAmbiguousAnswer(resolved.query, resolved.candidates),
        useLlm: false,
        groundingContext,
      };
    }
    if (resolved.status === 'matched') {
      const b = resolved.player;
      const statusText = b.isOut ? 'out' : 'not out';
      return {
        facts: {
          ...baseFacts,
          player: b.name,
          runs: b.runs,
          balls: b.balls,
          fours: b.fours,
          sixes: b.sixes,
          strikeRate: b.strikeRate,
          isOut: b.isOut,
        },
        deterministicAnswer: `${b.name} has scored ${pluralize(b.runs, 'run')} off ${pluralize(b.balls, 'ball')} (${pluralize(b.fours, 'four')}, ${pluralize(b.sixes, 'six', 'sixes')}, SR ${b.strikeRate}, ${statusText}).`,
        useLlm: false,
        groundingContext,
      };
    }
  }

  // 2. Specific bowler question (unambiguous entity resolution)
  const isBowlingQuery = /\b(wicket|wickets|bowl|bowled|bowling|economy|over|overs|conceded)\b/.test(q);
  if (isBowlingQuery) {
    const resolved = resolveMentionedPlayer(question, allBowlers, groundingContext.knownPlayers);
    if (resolved.status === 'ambiguous') {
      return {
        facts: { ...baseFacts, candidates: resolved.candidates },
        deterministicAnswer: formatAmbiguousAnswer(resolved.query, resolved.candidates),
        useLlm: false,
        groundingContext,
      };
    }
    if (resolved.status === 'matched') {
      const bw = resolved.player;
      return {
        facts: {
          ...baseFacts,
          bowler: bw.name,
          wickets: bw.wickets,
          runsConceded: bw.runsConceded,
          overs: bw.overs,
          economy: bw.economy,
        },
        deterministicAnswer: `${bw.name} has taken ${pluralize(bw.wickets, 'wicket')} for ${pluralize(bw.runsConceded, 'run')} in ${bw.overs} overs (economy ${bw.economy}).`,
        useLlm: false,
        groundingContext,
      };
    }
  }

  // 3. Top scorer / leading run scorer (LLM phrasing allowed with full grounding validation)
  if (/\b(top scorer|highest scorer|most runs|leading scorer|best batter|best batsman|who scored the most)\b/.test(q)) {
    const top = scoreboard.topScorer;
    if (!top) {
      return {
        facts: { ...baseFacts },
        deterministicAnswer: UNSUPPORTED_MESSAGE,
        useLlm: false,
        groundingContext,
      };
    }
    return {
      facts: {
        ...baseFacts,
        topScorer: top.name,
        runs: top.runs,
        balls: top.balls,
        fours: top.fours,
        sixes: top.sixes,
      },
      deterministicAnswer: `The top scorer so far is ${top.name} with ${pluralize(top.runs, 'run')} off ${pluralize(top.balls, 'ball')} (${pluralize(top.fours, 'four')}, ${pluralize(top.sixes, 'six', 'sixes')}).`,
      useLlm: true,
      groundingContext,
    };
  }

  // 4. Most wickets / top bowler (LLM phrasing allowed with full grounding validation)
  if (/\b(most wickets|top bowler|leading wicket|best bowler|highest wicket)\b/.test(q)) {
    const top = scoreboard.topWicketTaker;
    if (!top) {
      return {
        facts: { ...baseFacts },
        deterministicAnswer: UNSUPPORTED_MESSAGE,
        useLlm: false,
        groundingContext,
      };
    }
    return {
      facts: {
        ...baseFacts,
        topBowler: top.name,
        wickets: top.wickets,
        runsConceded: top.runsConceded,
        overs: top.overs,
      },
      deterministicAnswer: `${top.name} leads the bowling with ${pluralize(top.wickets, 'wicket')} for ${pluralize(top.runsConceded, 'run')} in ${top.overs} overs.`,
      useLlm: true,
      groundingContext,
    };
  }

  // 5. Current run rate / required run rate (deterministic)
  if (/\b(run rate|crr|rrr|required rate|scoring rate)\b/.test(q)) {
    let ans = `The current run rate for ${active.battingTeam} is ${active.runRate} (${active.totalRuns}/${active.wickets} in ${active.overs} overs).`;
    if (active.requiredRunRate !== null && active.requiredRuns !== null) {
      ans += ` Required run rate is ${active.requiredRunRate} with ${pluralize(active.requiredRuns, 'run')} needed.`;
    }
    return {
      facts: {
        ...baseFacts,
        battingTeam: active.battingTeam,
        runRate: active.runRate,
        overs: active.overs,
        totalRuns: active.totalRuns,
        wickets: active.wickets,
        requiredRunRate: active.requiredRunRate,
        requiredRuns: active.requiredRuns,
      },
      deterministicAnswer: ans,
      useLlm: false,
      groundingContext,
    };
  }

  // 6. Wickets fallen (deterministic)
  if (/\b(how many wickets|wickets fallen|wickets down|wickets lost|total wickets)\b/.test(q)) {
    return {
      facts: {
        ...baseFacts,
        battingTeam: active.battingTeam,
        wickets: active.wickets,
        totalRuns: active.totalRuns,
        overs: active.overs,
      },
      deterministicAnswer: `${active.battingTeam} have lost ${pluralize(active.wickets, 'wicket')} so far (${active.totalRuns}/${active.wickets} in ${active.overs} overs).`,
      useLlm: false,
      groundingContext,
    };
  }

  // 7. Last over runs (deterministic)
  if (/\b(last over|previous over|recent over)\b/.test(q)) {
    if (active.lastOverNumber === null || active.lastOverRuns === null) {
      const currentRuns = active.currentOverBalls.reduce((sum, b) => sum + b.runs, 0);
      return {
        facts: {
          ...baseFacts,
          overInProgress: true,
          runsSoFar: currentRuns,
          deliveries: active.currentOverBalls.length,
        },
        deterministicAnswer: `No full over has completed in the current innings yet; ${pluralize(currentRuns, 'run')} scored in the ongoing over so far.`,
        useLlm: false,
        groundingContext,
      };
    }
    return {
      facts: {
        ...baseFacts,
        lastOverNumber: active.lastOverNumber,
        lastOverRuns: active.lastOverRuns,
      },
      deterministicAnswer: `${pluralize(active.lastOverRuns, 'run')} ${active.lastOverRuns === 1 ? 'was' : 'were'} scored in the last completed over (Over ${active.lastOverNumber}).`,
      useLlm: false,
      groundingContext,
    };
  }

  // 8. Previous / last delivery (LLM phrasing allowed with full grounding validation)
  if (/\b(previous delivery|last ball|last delivery|previous ball|what just happened|what happened)\b/.test(q)) {
    const prev = scoreboard.recentBalls[0];
    return {
      facts: {
        ...baseFacts,
        over: `${prev.over_number - 1}.${prev.ball_number}`,
        striker: prev.striker_name,
        bowler: prev.bowler_name,
        runs: prev.runs,
        extraType: prev.extra_type,
        isWicket: prev.is_wicket,
        wicketType: prev.wicket_type,
        dismissedBatter: prev.dismissed_batter,
      },
      deterministicAnswer: formatPreviousBall(prev),
      useLlm: true,
      groundingContext,
    };
  }

  // 9. Current score / target / overs / status (deterministic)
  if (/\b(current score|score|what is the score|target|chase|extras|who is batting|who is bowling|overs)\b/.test(q)) {
    const prev = scoreboard.recentBalls[0];
    let ans = `${active.battingTeam} are ${active.totalRuns}/${active.wickets} in ${active.overs} overs (RR ${active.runRate}, extras ${active.extras}).`;
    if (active.targetRuns !== null && active.requiredRuns !== null) {
      ans += ` Target is ${active.targetRuns}; ${pluralize(active.requiredRuns, 'run')} required.`;
    }
    return {
      facts: {
        ...baseFacts,
        battingTeam: active.battingTeam,
        bowlingTeam: active.bowlingTeam,
        totalRuns: active.totalRuns,
        wickets: active.wickets,
        overs: active.overs,
        runRate: active.runRate,
        extras: active.extras,
        targetRuns: active.targetRuns,
        requiredRuns: active.requiredRuns,
        currentStriker: prev.striker_name,
        currentBowler: prev.bowler_name,
      },
      deterministicAnswer: ans,
      useLlm: false,
      groundingContext,
    };
  }

  // Unsupported / out-of-scope question — refuse cleanly without hallucinating
  return {
    facts: { ...baseFacts },
    deterministicAnswer: UNSUPPORTED_MESSAGE,
    useLlm: false,
    groundingContext,
  };
}

export async function askMatch(matchId: string, question: string): Promise<{ answer: string }> {
  const scoreboard = await matchService.getMatchScoreboardById(matchId);
  const plan = buildAnswerPlan(question, scoreboard);
  if (!plan.useLlm) {
    return { answer: plan.deterministicAnswer };
  }
  const answer = await phraseGroundedAnswer(
    question,
    plan.facts,
    plan.deterministicAnswer,
    plan.groundingContext
  );
  return { answer };
}
