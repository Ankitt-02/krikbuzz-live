import { describe, expect, it } from 'vitest';
import { getEnv } from '../src/config/env';
import { moderateChatMessage } from '../src/services/aiService';

const hasLiveKey = Boolean(getEnv().GEMINI_API_KEY?.trim());

describe.skipIf(!hasLiveKey)('Gemini live moderation smoke test (optional)', () => {
  it('approves benign cricket banter and blocks abusive text via Gemini', async () => {
    const allowed = await moderateChatMessage('What a killer yorker right in the blockhole!');
    expect(allowed.allowed).toBe(true);
    expect(allowed.provider).toBe('gemini');

    const blocked = await moderateChatMessage('You people are pathetic and deserve misery');
    expect(blocked.allowed).toBe(false);
    expect(blocked.provider).toBe('gemini');
  });
});
