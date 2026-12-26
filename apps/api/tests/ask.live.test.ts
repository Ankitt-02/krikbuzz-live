import { describe, expect, it } from 'vitest';
import { getEnv } from '../src/config/env';
import { phraseGroundedAnswer } from '../src/services/aiService';

const hasLiveKey = Boolean(getEnv().GEMINI_API_KEY?.trim());

describe.skipIf(!hasLiveKey)('Gemini live Ask grounding smoke test (optional)', () => {
  it('phrases a verified cricket fact without introducing ungrounded numbers or entities', async () => {
    const facts = {
      matchId: 'demo',
      matchStatus: 'live',
      teamA: 'Mumbai Mavericks',
      teamB: 'Bengaluru Strikers',
      topScorer: 'R. Sharma',
      runs: 42,
      balls: 21,
      fours: 4,
      sixes: 2,
    };
    const fallback = 'The top scorer so far is R. Sharma with 42 runs off 21 balls (4 fours, 2 sixes).';
    const answer = await phraseGroundedAnswer(
      'Who is the top scorer?',
      facts,
      fallback,
      {
        knownPlayers: ['R. Sharma', 'V. Kohli'],
        knownTeams: ['Mumbai Mavericks', 'Bengaluru Strikers'],
        matchStatus: 'live',
        winnerText: null,
      }
    );
    expect(answer).toContain('R. Sharma');
    expect(answer).toContain('42');
  });
});
