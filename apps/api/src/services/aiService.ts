import type { BallRecord, InningsScoreboard } from '@krikbuzz/shared';
import { getEnv } from '../config/env';
import {
  geminiClient as defaultGeminiClient,
  GeminiClientError,
  type GeminiClient,
  type GeminiErrorCode,
} from './geminiClient';
import {
  buildModerationPrompt,
  checkDeterministicModeration,
  validateModerationPayload,
  type ModerationCategory,
} from './moderationService';

export interface ModerationResult {
  allowed: boolean;
  category: ModerationCategory;
  reason?: string;
  provider: 'gemini' | 'heuristic';
  fallbackUsed: boolean;
}

export interface CommentaryResult {
  text: string;
  provider: 'gemini' | 'fallback';
}

export type CommentaryMode = 'selective' | 'all' | 'off';

export const WICKET_COMMENTARY_MIN_INTERVAL_MS = 4000;

export interface CommentaryGenerationOptions {
  hasActiveViewers?: boolean;
  mode?: CommentaryMode;
  minIntervalMs?: number;
  wicketMinIntervalMs?: number;
  now?: number;
}

export interface CommentaryEligibilityDecision {
  useGemini: boolean;
  reason: 'eligible' | 'mode_off' | 'no_viewers' | 'ineligible_event' | 'cooldown' | 'wicket_cooldown';
}

const lastCommentaryAttemptByMatch = new Map<string, number>();

export function resetCommentaryThrottleForTesting(): void {
  lastCommentaryAttemptByMatch.clear();
}

export function isGeminiEligibleBall(ball: BallRecord): boolean {
  return (
    ball.is_wicket ||
    ball.batter_runs === 6 ||
    ball.batter_runs === 4 ||
    ball.extra_type === 'noball'
  );
}

export function evaluateCommentaryEligibility(
  ball: BallRecord,
  options: CommentaryGenerationOptions = {}
): CommentaryEligibilityDecision {
  const env = getEnv();
  const mode = options.mode ?? env.GEMINI_COMMENTARY_MODE;
  if (mode === 'off') {
    return { useGemini: false, reason: 'mode_off' };
  }

  if (options.hasActiveViewers === false) {
    return { useGemini: false, reason: 'no_viewers' };
  }

  if (mode === 'selective' && !isGeminiEligibleBall(ball)) {
    return { useGemini: false, reason: 'ineligible_event' };
  }

  const now = options.now ?? Date.now();
  const minIntervalMs = options.minIntervalMs ?? env.GEMINI_COMMENTARY_MIN_INTERVAL_MS;
  const wicketMinIntervalMs = options.wicketMinIntervalMs ?? WICKET_COMMENTARY_MIN_INTERVAL_MS;
  const lastAttempt = lastCommentaryAttemptByMatch.get(ball.match_id);

  if (lastAttempt !== undefined) {
    const elapsed = now - lastAttempt;
    if (ball.is_wicket) {
      if (elapsed < wicketMinIntervalMs) {
        return { useGemini: false, reason: 'wicket_cooldown' };
      }
    } else if (elapsed < minIntervalMs) {
      return { useGemini: false, reason: 'cooldown' };
    }
  }

  return { useGemini: true, reason: 'eligible' };
}

function tryReserveCommentarySlot(
  ball: BallRecord,
  options: CommentaryGenerationOptions = {}
): CommentaryEligibilityDecision {
  const decision = evaluateCommentaryEligibility(ball, options);
  if (!decision.useGemini) {
    return decision;
  }
  const now = options.now ?? Date.now();
  lastCommentaryAttemptByMatch.set(ball.match_id, now);
  return decision;
}

interface ModerationLogEntry {
  event: 'moderation_decision';
  provider: 'gemini' | 'heuristic';
  allowed: boolean;
  category: ModerationCategory;
  fallbackUsed: boolean;
  durationMs: number;
  providerErrorCode?: GeminiErrorCode;
}

let activeClient: GeminiClient = defaultGeminiClient;
let moderationLogger: (entry: ModerationLogEntry) => void = (entry) => {
  if (entry.fallbackUsed && entry.providerErrorCode && entry.providerErrorCode !== 'MISSING_API_KEY') {
    console.warn('[moderation]', JSON.stringify(entry));
    return;
  }
  console.info('[moderation]', JSON.stringify(entry));
};

export function setGeminiClientForTesting(client: GeminiClient | null): void {
  activeClient = client ?? defaultGeminiClient;
}

export function setModerationLoggerForTesting(
  logger: ((entry: ModerationLogEntry) => void) | null
): void {
  moderationLogger =
    logger ??
    ((entry) => {
      if (entry.fallbackUsed && entry.providerErrorCode && entry.providerErrorCode !== 'MISSING_API_KEY') {
        console.warn('[moderation]', JSON.stringify(entry));
        return;
      }
      console.info('[moderation]', JSON.stringify(entry));
    });
}

export function getGeminiCircuitState() {
  return activeClient.getCircuitState();
}

function pickTemplate(templates: readonly string[], seed: number, offset = 0): string {
  const index = Math.abs(Math.trunc(seed) + offset) % templates.length;
  return templates[index];
}

export interface FallbackCommentaryOptions {
  seed?: number;
}

export function buildFallbackCommentary(
  ball: BallRecord,
  options: FallbackCommentaryOptions = {}
): string {
  const bowler = ball.bowler_name;
  const striker = ball.striker_name;
  const seed = options.seed ?? ball.seq;
  const runWord = (n: number) => `${n} run${n === 1 ? '' : 's'}`;

  if (ball.is_wicket) {
    const dismissed = ball.dismissed_batter ?? striker;
    if (ball.wicket_type === 'run_out') {
      return pickTemplate(
        [
          `WICKET! ${dismissed} is run out — huge breakthrough for ${ball.bowling_team}.`,
          `Run out! Direct pressure from ${ball.bowling_team} sends ${dismissed} back.`,
          `Gone! ${dismissed} falls short of the crease, run out for ${ball.batting_team}.`,
          `Big blow for ${ball.batting_team} — ${dismissed} is run out.`,
        ],
        seed,
        1
      );
    }
    const how = ball.wicket_type ?? 'out';
    return pickTemplate(
      [
        `WICKET! ${dismissed} is ${how} by ${bowler} — huge breakthrough for ${ball.bowling_team}.`,
        `Gone! ${bowler} gets ${dismissed} (${how}) for ${ball.bowling_team}.`,
        `Breakthrough! ${dismissed} departs ${how} off ${bowler}.`,
        `What a strike by ${bowler}! ${dismissed} is ${how}.`,
      ],
      seed,
      2
    );
  }

  if (ball.extra_type === 'wide') {
    const completed = Math.max(0, ball.extra_runs - 1);
    if (completed > 0) {
      return pickTemplate(
        [
          `Wide from ${bowler} plus ${runWord(completed)} run — ${ball.runs} added to ${ball.batting_team}.`,
          `${bowler} strays wide and concedes ${runWord(ball.runs)} in total.`,
          `Extra delivery down the line by ${bowler}; ${runWord(ball.runs)} from the wide.`,
          `Wide ball by ${bowler} with extra scrambling for ${runWord(ball.runs)}.`,
        ],
        seed,
        3
      );
    }
    return pickTemplate(
      [
        `Wide from ${bowler}, 1 extra run added to ${ball.batting_team}.`,
        `${bowler} drifts outside the line; wide called for 1 extra.`,
        `Signal goes out — wide ball from ${bowler}, 1 run added.`,
        `Off target by ${bowler}, wide ball concedes 1 extra.`,
      ],
      seed,
      4
    );
  }

  if (ball.extra_type === 'noball') {
    if (ball.batter_runs > 0) {
      return pickTemplate(
        [
          `No-ball by ${bowler}! ${striker} hits ${runWord(ball.batter_runs)} off it (${ball.runs} total).`,
          `Overstepped from ${bowler} — ${striker} collects ${runWord(ball.batter_runs)}, ${ball.runs} total runs.`,
          `No-ball conceded by ${bowler}; ${ball.runs} total runs with ${striker} taking ${runWord(ball.batter_runs)}.`,
          `Free hit coming! ${bowler} bowls a no-ball and concedes ${runWord(ball.runs)} total.`,
        ],
        seed,
        5
      );
    }
    return pickTemplate(
      [
        `No-ball by ${bowler}! ${runWord(ball.runs)} total conceded.`,
        `${bowler} oversteps — no-ball called, ${runWord(ball.runs)} added.`,
        `Costly front foot from ${bowler}, no-ball concedes ${runWord(ball.runs)}.`,
        `No-ball! ${bowler} gives away ${runWord(ball.runs)} and an extra delivery.`,
      ],
      seed,
      6
    );
  }

  if (ball.extra_type === 'bye') {
    return pickTemplate(
      [
        `${ball.runs} bye${ball.runs === 1 ? '' : 's'} taken off ${bowler}'s delivery.`,
        `Through past the keeper — ${ball.runs} bye${ball.runs === 1 ? '' : 's'} added for ${ball.batting_team}.`,
        `Smart running for ${ball.runs} bye${ball.runs === 1 ? '' : 's'} off ${bowler}.`,
      ],
      seed,
      7
    );
  }

  if (ball.extra_type === 'legbye') {
    return pickTemplate(
      [
        `${ball.runs} leg-bye${ball.runs === 1 ? '' : 's'} taken off ${bowler}'s delivery.`,
        `Off the pads from ${striker}, ${ball.runs} leg-bye${ball.runs === 1 ? '' : 's'} collected.`,
        `Deflected away off ${bowler} for ${ball.runs} leg-bye${ball.runs === 1 ? '' : 's'}.`,
      ],
      seed,
      8
    );
  }

  if (ball.batter_runs === 6) {
    return pickTemplate(
      [
        `SIX! ${striker} launches ${bowler} high over the ropes!`,
        `Maximum! ${striker} clears the boundary cleanly off ${bowler}.`,
        `Massive strike by ${striker} — six runs off ${bowler}!`,
        `Cleanly struck into the stands by ${striker} off ${bowler}.`,
        `Huge hit! ${striker} sends ${bowler} soaring for six.`,
      ],
      seed,
      9
    );
  }

  if (ball.batter_runs === 4) {
    return pickTemplate(
      [
        `FOUR! Crisp timing from ${striker} off ${bowler}.`,
        `Driven to the fence by ${striker}, four runs off ${bowler}.`,
        `Boundary! ${striker} pierces the gap against ${bowler}.`,
        `Timed sweetly by ${striker} — races away for four off ${bowler}.`,
        `Cracking shot from ${striker}, four runs off ${bowler}.`,
      ],
      seed,
      10
    );
  }

  if (ball.batter_runs === 3) {
    return pickTemplate(
      [
        `Superb running! ${striker} picks up three runs off ${bowler}.`,
        `${striker} drives into the deep and sprints back for three off ${bowler}.`,
        `Placed into the wide gap — three runs for ${striker} against ${bowler}.`,
        `Hard running between the wickets nets three runs for ${striker} off ${bowler}.`,
      ],
      seed,
      11
    );
  }

  if (ball.batter_runs === 2) {
    return pickTemplate(
      [
        `${striker} tucks ${bowler} into the gap and comes back for two.`,
        `Well placed by ${striker} — a comfortable pair of runs off ${bowler}.`,
        `Quick running earns two runs for ${striker} against ${bowler}.`,
        `Worked away nicely by ${striker} for a brace off ${bowler}.`,
        `Good placement from ${striker}; two runs added off ${bowler}.`,
      ],
      seed,
      12
    );
  }

  if (ball.batter_runs === 1) {
    return pickTemplate(
      [
        `${striker} works a single off ${bowler}.`,
        `Pushed into the gap by ${striker} for 1 run off ${bowler}.`,
        `Quick single taken by ${striker} against ${bowler}.`,
        `${striker} rotates strike with a tidy single off ${bowler}.`,
        `Soft hands from ${striker}, nudged away for 1 off ${bowler}.`,
      ],
      seed,
      13
    );
  }

  if (ball.batter_runs === 0) {
    return pickTemplate(
      [
        `Dot ball — tight line from ${bowler} to ${striker}.`,
        `No run; ${striker} defends solidly against ${bowler}.`,
        `Good delivery by ${bowler}, beats the bat of ${striker}.`,
        `Straight to the fielder, no run off ${bowler}.`,
        `Disciplined bowling from ${bowler}; ${striker} can't get it away.`,
      ],
      seed,
      14
    );
  }

  return `${striker} works ${runWord(ball.batter_runs)} off ${bowler}.`;
}

const COMMENTARY_MIN_LEN = 8;
const COMMENTARY_MAX_LEN = 200;

export function validateCommentaryOutput(
  candidate: string,
  ball: BallRecord,
  structuredBall: Record<string, unknown>
): { valid: true; text: string } | { valid: false; reason: string } {
  if (typeof candidate !== 'string') {
    return { valid: false, reason: 'non-string commentary' };
  }
  if (/[\r\n]/.test(candidate)) {
    return { valid: false, reason: 'multi-line commentary' };
  }
  const text = candidate.trim();
  if (text.length < COMMENTARY_MIN_LEN || text.length > COMMENTARY_MAX_LEN) {
    return { valid: false, reason: 'commentary length out of range' };
  }
  // Reject markdown formatting (headings, bold/italics, inline code, bullet lists)
  if (/(^#{1,6}\s|^\s*[-*]\s|\*\*|__|```|`)/.test(text)) {
    return { valid: false, reason: 'markdown formatting rejected' };
  }

  // Grounding check: numbers and entity references must come strictly from this delivery
  const grounding = validateAnswerGrounding(text, structuredBall, {
    knownTeams: [ball.batting_team, ball.bowling_team],
  });
  if (!grounding.grounded) {
    return { valid: false, reason: grounding.reason };
  }

  // Reject contradictory delivery outcomes
  const lower = text.toLowerCase();
  if (
    !ball.is_wicket &&
    /\b(wicket!|is out\b|dismissed|clean bowled|caught behind|caught at|caught by|lbw|stumped|run out|huge breakthrough)\b/i.test(
      lower
    )
  ) {
    return { valid: false, reason: 'contradictory wicket claim' };
  }
  if (ball.batter_runs < 6 && !ball.is_wicket && /\b(six!|maximum!|over the ropes|six runs)\b/i.test(lower)) {
    return { valid: false, reason: 'contradictory six claim' };
  }
  if (
    ball.batter_runs < 4 &&
    ball.extra_type === 'none' &&
    /\b(four!|four runs|boundary!|to the fence)\b/i.test(lower)
  ) {
    return { valid: false, reason: 'contradictory boundary claim' };
  }
  if (ball.extra_type === 'none' && ball.batter_runs > 0 && /\b(dot ball|no run)\b/i.test(lower)) {
    return { valid: false, reason: 'contradictory dot-ball claim' };
  }

  return { valid: true, text };
}

export async function generateBallCommentary(
  ball: BallRecord,
  options: CommentaryGenerationOptions = {}
): Promise<CommentaryResult> {
  // Synchronously evaluate eligibility and reserve the per-match cooldown slot
  // before any await so concurrent deliveries cannot bypass throttling.
  const eligibility = tryReserveCommentarySlot(ball, options);
  if (!eligibility.useGemini) {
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
      'Write exactly ONE plain-text sentence (max 18 words) describing ONLY this delivery.',
      'Do not use markdown, bullets, line breaks, or invent match scores, totals, statistics, or other players.',
      `Delivery: ${JSON.stringify(structuredBall)}`,
    ].join('\n');

    const text = await activeClient.generateText({
      operation: 'commentary',
      prompt,
    });
    const checked = validateCommentaryOutput(text, ball, structuredBall);
    if (!checked.valid) {
      console.warn(`[ai] rejected invalid Gemini commentary (${checked.reason}); using fallback`);
      return { text: buildFallbackCommentary(ball), provider: 'fallback' };
    }
    return { text: checked.text, provider: 'gemini' };
  } catch (err) {
    if (!(err instanceof GeminiClientError)) {
      console.warn('[ai] commentary fallback used:', err instanceof Error ? err.message : err);
    }
    return { text: buildFallbackCommentary(ball), provider: 'fallback' };
  }
}

export async function moderateChatMessage(text: string): Promise<ModerationResult> {
  const startedAt = Date.now();

  // 1-3. Deterministic hard-block layer always runs first and cannot be overridden by LLM approval
  const hardBlock = checkDeterministicModeration(text);
  if (hardBlock) {
    const durationMs = Date.now() - startedAt;
    moderationLogger({
      event: 'moderation_decision',
      provider: 'heuristic',
      allowed: false,
      category: hardBlock.category,
      fallbackUsed: false,
      durationMs,
    });
    return {
      allowed: false,
      category: hardBlock.category,
      reason: hardBlock.reason,
      provider: 'heuristic',
      fallbackUsed: false,
    };
  }

  // 4-6. Contextual Gemini moderation via centralized resilient client
  try {
    const parsed = await activeClient.generateJson(
      {
        operation: 'moderation',
        prompt: buildModerationPrompt(text),
      },
      validateModerationPayload
    );

    const durationMs = Date.now() - startedAt;
    moderationLogger({
      event: 'moderation_decision',
      provider: 'gemini',
      allowed: parsed.allowed,
      category: parsed.category,
      fallbackUsed: false,
      durationMs,
    });

    if (!parsed.allowed) {
      return {
        allowed: false,
        category: parsed.category,
        reason: parsed.reason,
        provider: 'gemini',
        fallbackUsed: false,
      };
    }

    return {
      allowed: true,
      category: 'safe',
      provider: 'gemini',
      fallbackUsed: false,
    };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const errorCode = err instanceof GeminiClientError ? err.code : undefined;
    moderationLogger({
      event: 'moderation_decision',
      provider: 'heuristic',
      allowed: true,
      category: 'safe',
      fallbackUsed: true,
      durationMs,
      providerErrorCode: errorCode,
    });
    return {
      allowed: true,
      category: 'safe',
      provider: 'heuristic',
      fallbackUsed: true,
    };
  }
}

export interface AskGroundingContext {
  knownPlayers?: string[];
  knownTeams?: string[];
  matchStatus?: string;
  winnerText?: string | null;
}

export async function phraseGroundedAnswer(
  question: string,
  facts: Record<string, unknown>,
  deterministicAnswer: string,
  context: AskGroundingContext = {}
): Promise<string> {
  try {
    const prompt = [
      'Answer the user question about a live cricket match using ONLY the verified facts JSON below.',
      'Rules:',
      '1. Keep it to 1-2 short, clear sentences.',
      '2. NEVER introduce any number, player, team, dismissal, or event not present in the verified facts JSON.',
      '3. NEVER claim a match winner or tie unless matchStatus is "completed" and winnerText is present.',
      '4. If the facts do not answer the question, reply exactly: "The current match data cannot answer that question."',
      `Facts: ${JSON.stringify(facts)}`,
      `Question: ${JSON.stringify(question)}`,
    ].join('\n');

    const candidate = await activeClient.generateText({
      operation: 'ask',
      prompt,
    });

    const check = validateAnswerGrounding(candidate, facts, context);
    if (!check.grounded) {
      console.warn(`[ai] rejected ungrounded Ask answer (${check.reason})`);
      return deterministicAnswer;
    }

    return candidate;
  } catch (err) {
    if (!(err instanceof GeminiClientError)) {
      console.warn('[ai] Ask fallback to deterministic answer:', err instanceof Error ? err.message : err);
    }
    return deterministicAnswer;
  }
}

export function extractNumbers(text: string): string[] {
  return text.match(/\d+(?:\.\d+)?/g) ?? [];
}

function collectFactValues(
  value: unknown,
  allowedExactNumbers: Set<number>,
  allowedNumericTokens: Set<string>,
  textParts: string[]
): void {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Preserve exact numeric value without Math.trunc() rounding/truncation loopholes
    allowedExactNumbers.add(value);
    allowedNumericTokens.add(String(value));
    return;
  }
  if (typeof value === 'string') {
    textParts.push(value);
    for (const num of extractNumbers(value)) {
      allowedNumericTokens.add(num);
      const parsed = Number(num);
      if (Number.isFinite(parsed)) {
        allowedExactNumbers.add(parsed);
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectFactValues(item, allowedExactNumbers, allowedNumericTokens, textParts);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const val of Object.values(value)) {
      collectFactValues(val, allowedExactNumbers, allowedNumericTokens, textParts);
    }
  }
}

export function areNumbersGrounded(answer: string, facts: Record<string, unknown>): boolean {
  const allowedExactNumbers = new Set<number>();
  const allowedNumericTokens = new Set<string>();
  const textParts: string[] = [];
  collectFactValues(facts, allowedExactNumbers, allowedNumericTokens, textParts);

  const answerNums = extractNumbers(answer);
  return answerNums.every((token) => {
    if (allowedNumericTokens.has(token)) {
      return true;
    }
    const numVal = Number(token);
    return Number.isFinite(numVal) && allowedExactNumbers.has(numVal);
  });
}

const DISMISSAL_TYPES = ['bowled', 'caught', 'lbw', 'run out', 'stumped', 'hit wicket'] as const;

const PROPER_NOUN_EXCLUDES = new Set([
  'the match',
  'current match',
  'match data',
  'run rate',
  'over number',
  'previous delivery',
  'last delivery',
  'top scorer',
  'top bowler',
  'strike rate',
]);

function normalizeEntity(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function validateAnswerGrounding(
  answer: string,
  facts: Record<string, unknown>,
  context: AskGroundingContext = {}
): { grounded: true } | { grounded: false; reason: string } {
  const allowedExactNumbers = new Set<number>();
  const allowedNumericTokens = new Set<string>();
  const textParts: string[] = [];
  collectFactValues(facts, allowedExactNumbers, allowedNumericTokens, textParts);

  // 1. Numeric precision grounding (no Math.trunc loophole)
  for (const token of extractNumbers(answer)) {
    if (allowedNumericTokens.has(token)) continue;
    const numVal = Number(token);
    if (!Number.isFinite(numVal) || !allowedExactNumbers.has(numVal)) {
      return { grounded: false, reason: `ungrounded number "${token}"` };
    }
  }

  const factsText = textParts.join(' ');
  const factsLower = factsText.toLowerCase();
  const factsNorm = normalizeEntity(factsText);
  const answerLower = answer.toLowerCase();
  const answerNorm = normalizeEntity(answer);

  // 2. Match result / outcome grounding
  const matchStatus = context.matchStatus ?? (typeof facts.matchStatus === 'string' ? facts.matchStatus : undefined);
  const winnerText = context.winnerText ?? (typeof facts.winnerText === 'string' ? facts.winnerText : null);
  const claimsResult = /\b(won the match|won by|is the winner|emerged victorious|defeated|match ended in a tie|ended in a tie)\b/i.test(answer);
  if (claimsResult) {
    if (matchStatus !== 'completed' || !winnerText) {
      return { grounded: false, reason: 'result claimed for incomplete or resultless match' };
    }
    const winnerIsTie = /\btied?\b/i.test(winnerText);
    const answerClaimsTie = /\btied?\b/i.test(answer);
    if (winnerIsTie !== answerClaimsTie) {
      return { grounded: false, reason: 'tie claim contradicts stored match result' };
    }
  }

  // 3. Dismissal & wicket event grounding
  for (const dismissal of DISMISSAL_TYPES) {
    const pattern = new RegExp(`\\b${dismissal.replace(' ', '\\s+')}\\b`, 'i');
    if (pattern.test(answerLower)) {
      const normalizedFactsDismissal = factsLower.replace(/_/g, ' ');
      if (!pattern.test(normalizedFactsDismissal)) {
        return { grounded: false, reason: `ungrounded dismissal "${dismissal}"` };
      }
    }
  }
  if (facts.isWicket === false && /\b(wicket|out|dismissed)\b/i.test(answerLower)) {
    return { grounded: false, reason: 'wicket claimed on non-wicket delivery' };
  }

  // 4. Known match players & teams check: any known player/team mentioned in the answer must be in facts
  for (const player of context.knownPlayers ?? []) {
    const normPlayer = normalizeEntity(player);
    if (!normPlayer) continue;
    if (answerNorm.includes(normPlayer) && !factsNorm.includes(normPlayer)) {
      return { grounded: false, reason: `ungrounded known player "${player}"` };
    }
  }
  for (const team of context.knownTeams ?? []) {
    const normTeam = normalizeEntity(team);
    if (!normTeam || normTeam.length < 3) continue;
    const teamPattern = new RegExp(`\\b${normTeam.replace(/\s+/g, '\\s+')}\\b`, 'i');
    if (teamPattern.test(answerNorm) && !teamPattern.test(factsNorm)) {
      return { grounded: false, reason: `ungrounded known team "${team}"` };
    }
  }

  // 5. Reject invented player-style ("X. Surname") or unfamiliar proper names not in facts
  const initialNames = answer.match(/\b[A-Z]\.\s*[A-Z][a-z]{2,}\b/g) ?? [];
  for (const name of initialNames) {
    if (!factsNorm.includes(normalizeEntity(name))) {
      return { grounded: false, reason: `ungrounded player reference "${name}"` };
    }
  }

  const twoWordNames = answer.match(/\b[A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}\b/g) ?? [];
  for (const phrase of twoWordNames) {
    const normPhrase = normalizeEntity(phrase);
    if (PROPER_NOUN_EXCLUDES.has(normPhrase)) continue;
    if (!factsNorm.includes(normPhrase)) {
      return { grounded: false, reason: `ungrounded entity "${phrase}"` };
    }
  }

  return { grounded: true };
}

function validateSummaryPayload(parsed: unknown): string[] | null {
  if (!Array.isArray(parsed) || parsed.length < 3) {
    return null;
  }
  const lines = parsed
    .slice(0, 3)
    .map((item) => (typeof item === 'string' ? item.replace(/\s+/g, ' ').trim() : ''))
    .filter(Boolean);
  return lines.length === 3 ? lines : null;
}

export interface InningsSummaryResult {
  lines: string[];
  provider: 'gemini' | 'fallback';
}

const summaryProviderByKey = new Map<string, 'gemini' | 'fallback'>();

export function recordSummaryProvider(
  matchId: string,
  cycleNumber: number,
  inningsNumber: number,
  provider: 'gemini' | 'fallback'
): void {
  const key = `${matchId}:${cycleNumber}:${inningsNumber}`;
  summaryProviderByKey.set(key, provider);
  // Bound memory across continuous demo cycles
  if (summaryProviderByKey.size > 200) {
    const oldest = summaryProviderByKey.keys().next().value;
    if (oldest !== undefined) summaryProviderByKey.delete(oldest);
  }
}

export function getSummaryProvider(
  matchId: string,
  cycleNumber: number,
  inningsNumber: number
): 'gemini' | 'fallback' | null {
  return summaryProviderByKey.get(`${matchId}:${cycleNumber}:${inningsNumber}`) ?? null;
}

export async function generateInningsSummaryWithMeta(
  innings: InningsScoreboard
): Promise<InningsSummaryResult> {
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

  try {
    const facts = {
      battingTeam: innings.battingTeam,
      bowlingTeam: innings.bowlingTeam,
      totalRuns: innings.totalRuns,
      wickets: innings.wickets,
      overs: innings.overs,
      runRate: innings.runRate,
      topBatter: topBatter ? { name: topBatter.name, runs: topBatter.runs, balls: topBatter.balls } : null,
      topBowler: topBowler
        ? {
            name: topBowler.name,
            wickets: topBowler.wickets,
            runsConceded: topBowler.runsConceded,
            overs: topBowler.overs,
          }
        : null,
    };

    const prompt = [
      'Write exactly 3 concise one-line cricket innings highlights using ONLY these facts.',
      'Return a JSON array of 3 strings.',
      `Facts: ${JSON.stringify(facts)}`,
    ].join('\n');

    const lines = await activeClient.generateJson(
      {
        operation: 'summary',
        prompt,
      },
      validateSummaryPayload
    );

    if (lines.every((line) => areNumbersGrounded(line, facts))) {
      return { lines, provider: 'gemini' };
    }
    return { lines: fallback, provider: 'fallback' };
  } catch {
    return { lines: fallback, provider: 'fallback' };
  }
}

export async function generateInningsSummary(innings: InningsScoreboard): Promise<string[]> {
  const result = await generateInningsSummaryWithMeta(innings);
  return result.lines;
}
