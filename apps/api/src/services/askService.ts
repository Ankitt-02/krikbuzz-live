import type { BallRecord, BatterStats, BowlerStats, MatchScoreboard } from '@krikbuzz/shared';
import { phraseGroundedAnswer } from './aiService';
import * as matchService from './matchService';

const UNSUPPORTED_MESSAGE = 'The current match data cannot answer that question.';

interface GroundedAnswerPlan {
  facts: Record<string, unknown>;
  deterministicAnswer: string;
  useLlm: boolean;
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function findMentionedPlayer<T extends { name: string }>(question: string, players: T[]): T | null {
  const q = normalize(question);
  for (const player of players) {
    const full = normalize(player.name);
    if (q.includes(full)) return player;
    const parts = full.split(' ');
    const last = parts[parts.length - 1];
    if (last && last.length >= 3 && new RegExp(`\\b${last}\\b`).test(q)) {
      return player;
    }
  }
  return null;
}

function formatPreviousBall(ball: BallRecord): string {
  const overLabel = `${ball.over_number - 1}.${ball.ball_number}`;
  if (ball.is_wicket) {
    const how = ball.wicket_type === 'run_out' ? 'run out' : `${ball.wicket_type ?? 'out'} by ${ball.bowler_name}`;
    return `On the previous delivery (${overLabel}), WICKET! ${ball.dismissed_batter ?? ball.striker_name} was ${how}.`;
  }
  if (ball.extra_type !== 'none') {
    return `On the previous delivery (${overLabel}), ${ball.bowler_name} conceded ${ball.runs} run${ball.runs === 1 ? '' : 's'} (${ball.extra_type}) to ${ball.striker_name}.`;
  }
  return `On the previous delivery (${overLabel}), ${ball.striker_name} scored ${ball.batter_runs} run${ball.batter_runs === 1 ? '' : 's'} off ${ball.bowler_name}.`;
}

export function buildAnswerPlan(question: string, scoreboard: MatchScoreboard): GroundedAnswerPlan {
  const q = normalize(question);
  const active = scoreboard.activeInnings;
  const allBatters: BatterStats[] = scoreboard.innings.flatMap((i) => i.batters);
  const allBowlers: BowlerStats[] = scoreboard.innings.flatMap((i) => i.bowlers);

  if (!active || scoreboard.recentBalls.length === 0) {
    return {
      facts: { match: scoreboard.match.title, ballsBowled: 0 },
      deterministicAnswer: UNSUPPORTED_MESSAGE,
      useLlm: false,
    };
  }

  // 1. Specific batter runs question
  const mentionedBatter = findMentionedPlayer(question, allBatters);
  if (mentionedBatter && /\b(run|runs|score|scored|batting|strike|six|sixes|four|fours|ball|balls|out)\b/.test(q)) {
    const facts = {
      player: mentionedBatter.name,
      runs: mentionedBatter.runs,
      balls: mentionedBatter.balls,
      fours: mentionedBatter.fours,
      sixes: mentionedBatter.sixes,
      strikeRate: mentionedBatter.strikeRate,
      isOut: mentionedBatter.isOut,
    };
    const statusText = mentionedBatter.isOut ? 'out' : 'not out';
    return {
      facts,
      deterministicAnswer: `${mentionedBatter.name} has scored ${mentionedBatter.runs} run${mentionedBatter.runs === 1 ? '' : 's'} off ${mentionedBatter.balls} ball${mentionedBatter.balls === 1 ? '' : 's'} (${mentionedBatter.fours} fours, ${mentionedBatter.sixes} sixes, SR ${mentionedBatter.strikeRate}, ${statusText}).`,
      useLlm: false,
    };
  }

  // 2. Specific bowler question
  const mentionedBowler = findMentionedPlayer(question, allBowlers);
  if (mentionedBowler && /\b(wicket|wickets|bowl|bowled|bowling|economy|over|overs|conceded)\b/.test(q)) {
    const facts = {
      bowler: mentionedBowler.name,
      wickets: mentionedBowler.wickets,
      runsConceded: mentionedBowler.runsConceded,
      overs: mentionedBowler.overs,
      economy: mentionedBowler.economy,
    };
    return {
      facts,
      deterministicAnswer: `${mentionedBowler.name} has taken ${mentionedBowler.wickets} wicket${mentionedBowler.wickets === 1 ? '' : 's'} for ${mentionedBowler.runsConceded} run${mentionedBowler.runsConceded === 1 ? '' : 's'} in ${mentionedBowler.overs} overs (economy ${mentionedBowler.economy}).`,
      useLlm: false,
    };
  }

  // 3. Top scorer / leading run scorer
  if (/\b(top scorer|highest scorer|most runs|leading scorer|best batter|best batsman|who scored the most)\b/.test(q)) {
    const top = scoreboard.topScorer;
    if (!top) return { facts: {}, deterministicAnswer: UNSUPPORTED_MESSAGE, useLlm: false };
    const facts = {
      topScorer: top.name,
      runs: top.runs,
      balls: top.balls,
      fours: top.fours,
      sixes: top.sixes,
    };
    return {
      facts,
      deterministicAnswer: `The top scorer so far is ${top.name} with ${top.runs} run${top.runs === 1 ? '' : 's'} off ${top.balls} ball${top.balls === 1 ? '' : 's'} (${top.fours} fours, ${top.sixes} sixes).`,
      useLlm: true,
    };
  }

  // 4. Most wickets / top bowler
  if (/\b(most wickets|top bowler|leading wicket|best bowler|highest wicket)\b/.test(q)) {
    const top = scoreboard.topWicketTaker;
    if (!top) return { facts: {}, deterministicAnswer: UNSUPPORTED_MESSAGE, useLlm: false };
    const facts = {
      topBowler: top.name,
      wickets: top.wickets,
      runsConceded: top.runsConceded,
      overs: top.overs,
    };
    return {
      facts,
      deterministicAnswer: `${top.name} leads the bowling with ${top.wickets} wicket${top.wickets === 1 ? '' : 's'} for ${top.runsConceded} run${top.runsConceded === 1 ? '' : 's'} in ${top.overs} overs.`,
      useLlm: true,
    };
  }

  // 5. Current run rate / required run rate
  if (/\b(run rate|crr|rrr|required rate|scoring rate)\b/.test(q)) {
    const facts = {
      battingTeam: active.battingTeam,
      runRate: active.runRate,
      overs: active.overs,
      totalRuns: active.totalRuns,
      requiredRunRate: active.requiredRunRate,
      requiredRuns: active.requiredRuns,
    };
    let ans = `The current run rate for ${active.battingTeam} is ${active.runRate} (${active.totalRuns}/${active.wickets} in ${active.overs} overs).`;
    if (active.requiredRunRate !== null && active.requiredRuns !== null) {
      ans += ` Required run rate is ${active.requiredRunRate} with ${active.requiredRuns} runs needed.`;
    }
    return { facts, deterministicAnswer: ans, useLlm: false };
  }

  // 6. Wickets fallen
  if (/\b(how many wickets|wickets fallen|wickets down|wickets lost|total wickets)\b/.test(q)) {
    const facts = {
      battingTeam: active.battingTeam,
      wickets: active.wickets,
      totalRuns: active.totalRuns,
      overs: active.overs,
    };
    return {
      facts,
      deterministicAnswer: `${active.battingTeam} have lost ${active.wickets} wicket${active.wickets === 1 ? '' : 's'} so far (${active.totalRuns}/${active.wickets} in ${active.overs} overs).`,
      useLlm: false,
    };
  }

  // 7. Last over runs
  if (/\b(last over|previous over|recent over)\b/.test(q)) {
    if (active.lastOverNumber === null || active.lastOverRuns === null) {
      const currentRuns = active.currentOverBalls.reduce((sum, b) => sum + b.runs, 0);
      return {
        facts: { overInProgress: true, runsSoFar: currentRuns, deliveries: active.currentOverBalls.length },
        deterministicAnswer: `No full over has completed in the current innings yet; ${currentRuns} run${currentRuns === 1 ? '' : 's'} scored in the ongoing over so far.`,
        useLlm: false,
      };
    }
    return {
      facts: { lastOverNumber: active.lastOverNumber, lastOverRuns: active.lastOverRuns },
      deterministicAnswer: `${active.lastOverRuns} run${active.lastOverRuns === 1 ? '' : 's'} were scored in the last completed over (Over ${active.lastOverNumber}).`,
      useLlm: false,
    };
  }

  // 8. Previous / last delivery
  if (/\b(previous delivery|last ball|last delivery|previous ball|what just happened|what happened)\b/.test(q)) {
    const prev = scoreboard.recentBalls[0];
    return {
      facts: {
        over: `${prev.over_number - 1}.${prev.ball_number}`,
        striker: prev.striker_name,
        bowler: prev.bowler_name,
        runs: prev.runs,
        extraType: prev.extra_type,
        isWicket: prev.is_wicket,
        wicketType: prev.wicket_type,
      },
      deterministicAnswer: formatPreviousBall(prev),
      useLlm: true,
    };
  }

  // 9. Current score / target / match status
  if (/\b(current score|score|what is the score|target|chase|extras|who is batting|who is bowling|overs)\b/.test(q)) {
    const prev = scoreboard.recentBalls[0];
    const facts = {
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
    };
    let ans = `${active.battingTeam} are ${active.totalRuns}/${active.wickets} in ${active.overs} overs (RR ${active.runRate}, extras ${active.extras}).`;
    if (active.targetRuns !== null && active.requiredRuns !== null) {
      ans += ` Target is ${active.targetRuns}; ${active.requiredRuns} runs required.`;
    }
    return { facts, deterministicAnswer: ans, useLlm: false };
  }

  // Unsupported / out-of-scope question — refuse cleanly without hallucinating
  return {
    facts: {},
    deterministicAnswer: UNSUPPORTED_MESSAGE,
    useLlm: false,
  };
}

export async function askMatch(matchId: string, question: string): Promise<{ answer: string }> {
  const scoreboard = await matchService.getMatchScoreboardById(matchId);
  const plan = buildAnswerPlan(question, scoreboard);
  if (!plan.useLlm) {
    return { answer: plan.deterministicAnswer };
  }
  const answer = await phraseGroundedAnswer(question, plan.facts, plan.deterministicAnswer);
  return { answer };
}
