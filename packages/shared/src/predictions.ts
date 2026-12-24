import type { PredictionBucket } from './types';

export const PREDICTION_BUCKETS: readonly PredictionBucket[] = ['0-5', '6-10', '11+'] as const;

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predicted: PredictionBucket, actual: PredictionBucket): 0 | 3 | 10 {
  if (predicted === actual) return 10;
  const order: Record<PredictionBucket, number> = { '0-5': 0, '6-10': 1, '11+': 2 };
  return Math.abs(order[predicted] - order[actual]) === 1 ? 3 : 0;
}

export function getNextOpenOver(
  inningsBalls: Array<{ innings: number; over_number: number; is_legal: boolean }>,
  inningsNumber: number,
  oversPerInnings: number
): { nextOpenOver: number | null; currentOverStarted: boolean } {
  const relevant = inningsBalls.filter((b) => b.innings === inningsNumber);
  const legalCount = relevant.filter((b) => b.is_legal).length;
  const currentOver = Math.floor(legalCount / 6) + 1;

  if (currentOver > oversPerInnings) {
    return { nextOpenOver: null, currentOverStarted: true };
  }

  const currentOverStarted = relevant.some((b) => b.over_number === currentOver);
  const nextOpen = currentOverStarted ? currentOver + 1 : currentOver;
  return {
    nextOpenOver: nextOpen <= oversPerInnings ? nextOpen : null,
    currentOverStarted,
  };
}
