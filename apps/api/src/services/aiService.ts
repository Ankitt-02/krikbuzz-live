import { GoogleGenerativeAI } from '@google/generative-ai';
import type { BallRecord, InningsScoreboard } from '@krikbuzz/shared';
import { getEnv } from '../config/env';

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
  provider: 'gemini' | 'heuristic';
}

export interface CommentaryResult {
  text: string;
  provider: 'gemini' | 'fallback';
}

// High-confidence abusive/hateful patterns checked locally first (also acts as safe guard if AI provider is down).
const SEVERE_ABUSE_PATTERNS: RegExp[] = [
  /\b(kill yourself|kys|die in a fire|go die)\b/i,
  /\b(i(?:'ll| will) (?:kill|murder|hurt|shoot) you)\b/i,
  /\b(fuck(?:ing|er|ers)?\s+(?:you|off|your|all)|motherfucker|cunt|bitchass)\b/i,
  /\b(nigger|nigga|faggot|retard(?:ed)?|chink|spic|kike)\b/i,
  /\b(terrorist|vermin|subhuman)\s+(?:fans?|players?|scum|team)\b/i,
  /\b(scum|trash)\s+(?:go back to your country)\b/i,
];

let cachedClient: { apiKey: string; genAI: GoogleGenerativeAI } | null = null;

function getGeminiModel() {
  const env = getEnv();
  if (!env.GEMINI_API_KEY) return null;
  if (!cachedClient || cachedClient.apiKey !== env.GEMINI_API_KEY) {
    cachedClient = {
      apiKey: env.GEMINI_API_KEY,
      genAI: new GoogleGenerativeAI(env.GEMINI_API_KEY),
    };
  }
  return cachedClient.genAI.getGenerativeModel({ model: env.GEMINI_MODEL });
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function buildFallbackCommentary(ball: BallRecord): string {
  const overTag = `${ball.over_number - 1}.${ball.ball_number}`;
  const bowler = ball.bowler_name;
  const striker = ball.striker_name;

  if (ball.is_wicket) {
    const how = ball.wicket_type === 'run_out' ? 'run out' : `${ball.wicket_type ?? 'out'} by ${bowler}`;
    return `${overTag}: WICKET! ${ball.dismissed_batter ?? striker} is ${how} — huge breakthrough for ${ball.bowling_team}.`;
  }
  if (ball.extra_type === 'wide') {
    return `${overTag}: Wide from ${bowler}, ${ball.runs} extra run${ball.runs === 1 ? '' : 's'} added to ${ball.batting_team}.`;
  }
  if (ball.extra_type === 'noball') {
    return `${overTag}: No-ball by ${bowler}! ${ball.runs} total run${ball.runs === 1 ? '' : 's'} conceded.`;
  }
  if (ball.extra_type === 'bye' || ball.extra_type === 'legbye') {
    return `${overTag}: ${ball.runs} ${ball.extra_type}${ball.runs === 1 ? '' : 's'} taken off ${bowler}'s delivery.`;
  }
  if (ball.batter_runs === 6) {
    const lines = [
      `${overTag}: SIX! ${striker} launches ${bowler} high over the ropes!`,
      `${overTag}: Maximum! ${striker} clears the boundary cleanly off ${bowler}.`,
      `${overTag}: Massive strike by ${striker} — six runs off ${bowler}!`,
    ];
    return lines[ball.seq % lines.length];
  }
  if (ball.batter_runs === 4) {
    const lines = [
      `${overTag}: FOUR! Crisp timing from ${striker} off ${bowler}.`,
      `${overTag}: Driven to the fence by ${striker}, four runs off ${bowler}.`,
      `${overTag}: Boundary! ${striker} pierces the gap against ${bowler}.`,
    ];
    return lines[ball.seq % lines.length];
  }
  if (ball.batter_runs === 0) {
    const lines = [
      `${overTag}: Dot ball — tight line from ${bowler} to ${striker}.`,
      `${overTag}: No run; ${striker} defends solidly against ${bowler}.`,
      `${overTag}: Good delivery by ${bowler}, beats the bat of ${striker}.`,
    ];
    return lines[ball.seq % lines.length];
  }
  return `${overTag}: ${striker} works ${ball.batter_runs} run${ball.batter_runs === 1 ? '' : 's'} off ${bowler}.`;
}

export async function generateBallCommentary(ball: BallRecord): Promise<CommentaryResult> {
  const model = getGeminiModel();
  if (!model) {
    return { text: buildFallbackCommentary(ball), provider: 'fallback' };
  }

  const structuredBall = {
    over: `${ball.over_number - 1}.${ball.ball_number}`,
    battingTeam: ball.batting_team,
    bowlingTeam: ball.bowling_team,
    striker: ball.striker_name,
    bowler: ball.bowler_name,
    totalRuns: ball.runs,
    batterRuns: ball.batter_runs,
    extraRuns: ball.extra_runs,
    extraType: ball.extra_type,
    isWicket: ball.is_wicket,
    wicketType: ball.wicket_type,
    dismissedBatter: ball.dismissed_batter,
    eventLabel: ball.event_label,
  };

  try {
    const prompt = [
      'You are a concise live cricket commentator.',
      'Write exactly ONE crisp sentence (max 18 words) describing ONLY this delivery.',
      'Do not invent match scores, totals, or future events not in the JSON.',
      `Delivery: ${JSON.stringify(structuredBall)}`,
    ].join('\n');

    const result = await withTimeout(model.generateContent(prompt), 6000, 'Gemini commentary');
    const text = result.response.text().replace(/\s+/g, ' ').trim();
    if (!text) {
      return { text: buildFallbackCommentary(ball), provider: 'fallback' };
    }
    return { text: text.slice(0, 240), provider: 'gemini' };
  } catch (err) {
    console.warn('[ai] commentary fallback used:', err instanceof Error ? err.message : err);
    return { text: buildFallbackCommentary(ball), provider: 'fallback' };
  }
}

export async function moderateChatMessage(text: string): Promise<ModerationResult> {
  for (const pattern of SEVERE_ABUSE_PATTERNS) {
    if (pattern.test(text)) {
      return {
        allowed: false,
        reason: 'Message blocked for abusive or hateful language',
        provider: 'heuristic',
      };
    }
  }

  const model = getGeminiModel();
  if (!model) {
    return { allowed: true, provider: 'heuristic' };
  }

  try {
    const prompt = [
      'You are a strict but fair chat moderator for a live cricket fan chat.',
      'Block ONLY genuinely abusive, hateful, threatening, harassing, or explicit slur content.',
      'ALLOW normal cricket banter, excitement, criticism of shots/bowling, team rivalry, and mild frustration.',
      'Respond with strict JSON only: {"allowed": true|false, "reason": "short reason if blocked"}',
      `Message: ${JSON.stringify(text)}`,
    ].join('\n');

    const result = await withTimeout(model.generateContent(prompt), 5000, 'Gemini moderation');
    const raw = result.response.text().trim();
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return { allowed: true, provider: 'heuristic' };
    }
    const parsed = JSON.parse(jsonMatch[0]) as { allowed?: unknown; reason?: unknown };
    if (parsed.allowed === false) {
      return {
        allowed: false,
        reason: typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim().slice(0, 140)
          : 'Message blocked by content moderation',
        provider: 'gemini',
      };
    }
    return { allowed: true, provider: 'gemini' };
  } catch (err) {
    console.warn('[ai] moderation provider unavailable, allowing after heuristic check:', err instanceof Error ? err.message : err);
    return { allowed: true, provider: 'heuristic' };
  }
}

export async function phraseGroundedAnswer(
  question: string,
  facts: Record<string, unknown>,
  deterministicAnswer: string
): Promise<string> {
  const model = getGeminiModel();
  if (!model) {
    return deterministicAnswer;
  }

  try {
    const prompt = [
      'Answer the user question about a live cricket match using ONLY the verified facts JSON below.',
      'Rules:',
      '1. Keep it to 1-2 short, clear sentences.',
      '2. NEVER introduce any number, player, or event not present in the verified facts JSON.',
      '3. If the facts do not answer the question, reply exactly: "The current match data cannot answer that question."',
      `Facts: ${JSON.stringify(facts)}`,
      `Question: ${JSON.stringify(question)}`,
    ].join('\n');

    const result = await withTimeout(model.generateContent(prompt), 6000, 'Gemini ask');
    const candidate = result.response.text().replace(/\s+/g, ' ').trim();
    if (!candidate) return deterministicAnswer;

    // Grounding check: ensure every numeric token in the LLM answer exists in the facts JSON
    if (!areNumbersGrounded(candidate, facts)) {
      console.warn('[ai] rejected ungrounded numeric claim in Ask answer');
      return deterministicAnswer;
    }

    return candidate;
  } catch (err) {
    console.warn('[ai] Ask fallback to deterministic answer:', err instanceof Error ? err.message : err);
    return deterministicAnswer;
  }
}

export function extractNumbers(text: string): string[] {
  return text.match(/\d+(?:\.\d+)?/g) ?? [];
}

function collectFactNumbers(value: unknown, target: Set<string>): void {
  if (typeof value === 'number' && Number.isFinite(value)) {
    target.add(String(value));
    target.add(value.toFixed(2));
    target.add(value.toFixed(1));
    target.add(String(Math.trunc(value)));
    return;
  }
  if (typeof value === 'string') {
    for (const num of extractNumbers(value)) {
      target.add(num);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectFactNumbers(item, target);
    return;
  }
  if (value && typeof value === 'object') {
    for (const val of Object.values(value)) collectFactNumbers(val, target);
  }
}

export function areNumbersGrounded(answer: string, facts: Record<string, unknown>): boolean {
  const allowed = new Set<string>();
  collectFactNumbers(facts, allowed);
  const answerNums = extractNumbers(answer);
  return answerNums.every((n) => allowed.has(n));
}

export async function generateInningsSummary(innings: InningsScoreboard): Promise<string[]> {
  const topBatter = [...innings.batters].sort((a, b) => b.runs - a.runs)[0];
  const topBowler = [...innings.bowlers].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0];

  const fallback = [
    `${innings.battingTeam} finished on ${innings.totalRuns}/${innings.wickets} in ${innings.overs} overs (RR ${innings.runRate}).`,
    topBatter
      ? `Top scorer: ${topBatter.name} with ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours}x4, ${topBatter.sixes}x6).`
      : `Steady batting effort throughout the innings with ${innings.extras} extras.`,
    topBowler
      ? `Best bowling: ${topBowler.name} returned ${topBowler.wickets}/${topBowler.runsConceded} in ${topBowler.overs} overs.`
      : `${innings.bowlingTeam} worked hard to contain the run rate.`,
  ];

  const model = getGeminiModel();
  if (!model) return fallback;

  try {
    const facts = {
      battingTeam: innings.battingTeam,
      bowlingTeam: innings.bowlingTeam,
      totalRuns: innings.totalRuns,
      wickets: innings.wickets,
      overs: innings.overs,
      runRate: innings.runRate,
      topBatter: topBatter ? { name: topBatter.name, runs: topBatter.runs, balls: topBatter.balls } : null,
      topBowler: topBowler ? { name: topBowler.name, wickets: topBowler.wickets, runsConceded: topBowler.runsConceded, overs: topBowler.overs } : null,
    };

    const prompt = [
      'Write exactly 3 concise one-line cricket innings highlights using ONLY these facts.',
      'Return a JSON array of 3 strings.',
      `Facts: ${JSON.stringify(facts)}`,
    ].join('\n');

    const result = await withTimeout(model.generateContent(prompt), 6000, 'Gemini summary');
    const raw = result.response.text().trim();
    const match = raw.match(/\[[\s\S]*\]/);
    if (!match) return fallback;
    const parsed = JSON.parse(match[0]);
    if (!Array.isArray(parsed) || parsed.length < 3) return fallback;
    const lines = parsed.slice(0, 3).map((s) => String(s).trim()).filter(Boolean);
    if (lines.length === 3 && lines.every((line) => areNumbersGrounded(line, facts))) {
      return lines;
    }
    return fallback;
  } catch {
    return fallback;
  }
}
