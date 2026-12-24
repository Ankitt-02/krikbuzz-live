import type { ChatMessageRecord } from '@krikbuzz/shared';
import * as repo from '../db/repository';
import { SlidingWindowRateLimiter } from '../middleware/rateLimiter';
import { AppError } from '../utils/errors';
import { moderateChatMessage } from './aiService';
import type { MatchWebSocketHub } from '../ws/wsHub';

// 5 messages per 10 seconds per user
export const chatRateLimiter = new SlidingWindowRateLimiter(5, 10_000);

export async function getRecentChat(matchId: string): Promise<ChatMessageRecord[]> {
  const match = await repo.getMatchById(matchId);
  if (!match) {
    throw new AppError(404, `Match "${matchId}" not found`, 'MATCH_NOT_FOUND');
  }
  return repo.getChatMessages(matchId, 50);
}

export async function postChatMessage(
  input: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
  },
  wsHub?: MatchWebSocketHub
): Promise<ChatMessageRecord> {
  const match = await repo.getMatchById(input.matchId);
  if (!match) {
    throw new AppError(404, `Match "${input.matchId}" not found`, 'MATCH_NOT_FOUND');
  }

  const limit = chatRateLimiter.check(input.userId);
  if (!limit.allowed) {
    throw new AppError(
      429,
      `Rate limit exceeded: max 5 messages per 10 seconds. Try again in ${limit.retryAfterSeconds}s.`,
      'RATE_LIMITED'
    );
  }

  // Moderation MUST complete before saving or broadcasting to other fans
  const moderation = await moderateChatMessage(input.text);
  if (!moderation.allowed) {
    throw new AppError(
      422,
      moderation.reason ?? 'Message blocked by moderation',
      'MODERATION_BLOCKED'
    );
  }

  const saved = await repo.saveChatMessage({
    matchId: input.matchId,
    userId: input.userId,
    userName: input.userName,
    text: input.text.trim(),
  });

  wsHub?.broadcastEvent(input.matchId, { type: 'chat', data: saved });
  return saved;
}
