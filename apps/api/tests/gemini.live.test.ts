import { describe, expect, it } from 'vitest';
import { getEnv } from '../src/config/env';
import { geminiClient } from '../src/services/geminiClient';

const hasLiveKey = Boolean(getEnv().GEMINI_API_KEY?.trim());

describe.skipIf(!hasLiveKey)('Gemini live provider smoke test (optional)', () => {
  it('returns a minimal non-empty response without touching Supabase', async () => {
    const text = await geminiClient.generateText({
      operation: 'commentary',
      prompt: 'Reply with exactly: OK',
      maxOutputTokens: 16,
      timeoutMs: 8000,
    });
    expect(text.length).toBeGreaterThan(0);
    expect(geminiClient.getCircuitState().state).toBe('CLOSED');
  });
});
