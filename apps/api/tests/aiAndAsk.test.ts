import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildMatchScoreboard, type BallRecord, type MatchRecord } from '@krikbuzz/shared';
import {
  areNumbersGrounded,
  generateBallCommentary,
  moderateChatMessage,
  setGeminiClientForTesting,
} from '../src/services/aiService';
import { createGeminiClient } from '../src/services/geminiClient';
import { buildAnswerPlan } from '../src/services/askService';

const baseMatch: MatchRecord = {
  id: 'demo',
  title: 'Mumbai Mavericks vs Bengaluru Strikers',
  venue: 'Wankhede Stadium',
  format: 'T20',
  overs_per_innings: 20,
  team_a: 'Mumbai Mavericks',
  team_a_short: 'MUM',
  team_b: 'Bengaluru Strikers',
  team_b_short: 'BLR',
  status: 'live',
  is_demo: true,
  cycle_number: 1,
  current_innings: 1,
  last_seq: 6,
  winner_text: null,
  simulator_enabled: true,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const sampleBalls: BallRecord[] = [
  { id: '1', match_id: 'demo', cycle_number: 1, seq: 1, innings: 1, over_number: 1, ball_number: 1, runs: 4, batter_runs: 4, extra_runs: 0, extra_type: 'none', is_legal: true, is_wicket: false, wicket_type: null, dismissed_batter: null, striker_name: 'R. Sharma', non_striker_name: 'I. Kishan', bowler_name: 'M. Siraj', batting_team: 'Mumbai Mavericks', bowling_team: 'Bengaluru Strikers', event_label: '4', created_at: new Date().toISOString() },
  { id: '2', match_id: 'demo', cycle_number: 1, seq: 2, innings: 1, over_number: 1, ball_number: 2, runs: 6, batter_runs: 6, extra_runs: 0, extra_type: 'none', is_legal: true, is_wicket: false, wicket_type: null, dismissed_batter: null, striker_name: 'R. Sharma', non_striker_name: 'I. Kishan', bowler_name: 'M. Siraj', batting_team: 'Mumbai Mavericks', bowling_team: 'Bengaluru Strikers', event_label: '6', created_at: new Date().toISOString() },
  { id: '3', match_id: 'demo', cycle_number: 1, seq: 3, innings: 1, over_number: 1, ball_number: 3, runs: 1, batter_runs: 1, extra_runs: 0, extra_type: 'none', is_legal: true, is_wicket: false, wicket_type: null, dismissed_batter: null, striker_name: 'R. Sharma', non_striker_name: 'I. Kishan', bowler_name: 'M. Siraj', batting_team: 'Mumbai Mavericks', bowling_team: 'Bengaluru Strikers', event_label: '1', created_at: new Date().toISOString() },
  { id: '4', match_id: 'demo', cycle_number: 1, seq: 4, innings: 1, over_number: 1, ball_number: 4, runs: 0, batter_runs: 0, extra_runs: 0, extra_type: 'none', is_legal: true, is_wicket: true, wicket_type: 'bowled', dismissed_batter: 'I. Kishan', striker_name: 'I. Kishan', non_striker_name: 'R. Sharma', bowler_name: 'M. Siraj', batting_team: 'Mumbai Mavericks', bowling_team: 'Bengaluru Strikers', event_label: 'W', created_at: new Date().toISOString() },
  { id: '5', match_id: 'demo', cycle_number: 1, seq: 5, innings: 1, over_number: 1, ball_number: 5, runs: 2, batter_runs: 2, extra_runs: 0, extra_type: 'none', is_legal: true, is_wicket: false, wicket_type: null, dismissed_batter: null, striker_name: 'S. Yadav', non_striker_name: 'R. Sharma', bowler_name: 'M. Siraj', batting_team: 'Mumbai Mavericks', bowling_team: 'Bengaluru Strikers', event_label: '2', created_at: new Date().toISOString() },
  { id: '6', match_id: 'demo', cycle_number: 1, seq: 6, innings: 1, over_number: 1, ball_number: 6, runs: 0, batter_runs: 0, extra_runs: 0, extra_type: 'none', is_legal: true, is_wicket: false, wicket_type: null, dismissed_batter: null, striker_name: 'S. Yadav', non_striker_name: 'R. Sharma', bowler_name: 'M. Siraj', batting_team: 'Mumbai Mavericks', bowling_team: 'Bengaluru Strikers', event_label: '0', created_at: new Date().toISOString() },
];

describe('AI moderation and commentary', () => {
  beforeEach(() => {
    setGeminiClientForTesting(
      createGeminiClient({
        getConfig: () => ({ apiKey: '', model: 'gemini-3.1-flash-lite' }),
        logger: () => {},
      })
    );
  });

  afterEach(() => {
    setGeminiClientForTesting(null);
  });

  it('blocks abusive and hateful messages while allowing normal cricket banter', async () => {
    const blocked1 = await moderateChatMessage('Go die, you idiot fan');
    expect(blocked1.allowed).toBe(false);

    const blocked2 = await moderateChatMessage('Fuck you, worst umpire ever');
    expect(blocked2.allowed).toBe(false);

    const allowed1 = await moderateChatMessage('What a terrible shot, bowler owned him!');
    expect(allowed1.allowed).toBe(true);

    const allowed2 = await moderateChatMessage('Mumbai are smashing Bengaluru right now!');
    expect(allowed2.allowed).toBe(true);
  });

  it('generates concise fallback commentary when AI key is not set', async () => {
    const c = await generateBallCommentary(sampleBalls[1]);
    expect(c.provider).toBe('fallback');
    expect(c.text).toContain('R. Sharma');
    expect(c.text).toContain('M. Siraj');
    expect(c.text.length).toBeGreaterThan(10);
  });
});

describe('Ask the Match grounding', () => {
  const scoreboard = buildMatchScoreboard(baseMatch, [], sampleBalls);

  it('answers supported statistical questions deterministically from match data', () => {
    expect(buildAnswerPlan('Who is the top scorer?', scoreboard).deterministicAnswer).toContain('R. Sharma');
    expect(buildAnswerPlan('Who is the top scorer?', scoreboard).deterministicAnswer).toContain('11');

    expect(buildAnswerPlan('How many runs has Sharma scored?', scoreboard).deterministicAnswer).toContain('11 runs');
    expect(buildAnswerPlan('What is the current run rate?', scoreboard).deterministicAnswer).toContain('13');
    expect(buildAnswerPlan('How many wickets have fallen?', scoreboard).deterministicAnswer).toContain('1 wicket');
    expect(buildAnswerPlan('Which bowler has taken the most wickets?', scoreboard).deterministicAnswer).toContain('M. Siraj');
    expect(buildAnswerPlan('How many runs were scored in the last over?', scoreboard).deterministicAnswer).toContain('13 runs');
    expect(buildAnswerPlan('What happened in the previous delivery?', scoreboard).deterministicAnswer).toContain('S. Yadav');
  });

  it('refuses unsupported questions without hallucinating', () => {
    const plan = buildAnswerPlan('What will the weather be like tomorrow in London?', scoreboard);
    expect(plan.deterministicAnswer).toBe('The current match data cannot answer that question.');
    expect(plan.useLlm).toBe(false);
  });

  it('rejects LLM responses that introduce ungrounded numeric claims', () => {
    const facts = { player: 'R. Sharma', runs: 11, balls: 3 };
    expect(areNumbersGrounded('R. Sharma has scored 11 runs off 3 balls.', facts)).toBe(true);
    expect(areNumbersGrounded('R. Sharma has scored 45 runs off 12 balls.', facts)).toBe(false);
  });
});
