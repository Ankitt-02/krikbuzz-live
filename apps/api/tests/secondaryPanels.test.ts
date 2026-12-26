import { describe, expect, it } from 'vitest';
import {
  formatOverRange,
  getNextOpenOver,
  getPredictionOutcomeLabel,
  scorePrediction,
} from '@krikbuzz/shared';

describe('secondary panel helpers and prediction display conventions', () => {
  it('formats 1-based over numbers as cricket completed-over ranges', () => {
    expect(formatOverRange(1)).toBe('0.0–0.6');
    expect(formatOverRange(4)).toBe('3.0–3.6');
    expect(formatOverRange(5)).toBe('4.0–4.6');
    expect(formatOverRange(20)).toBe('19.0–19.6');
  });

  it('aligns locked in-progress over with next eligible prediction target', () => {
    // At 3.2 (3 full overs + 2 balls in Over 4), Over 4 is locked and Over 5 (4.0–4.6) is open
    const balls = [
      ...Array.from({ length: 18 }, (_, i) => ({
        innings: 1,
        over_number: Math.floor(i / 6) + 1,
        is_legal: true,
      })),
      { innings: 1, over_number: 4, is_legal: true },
      { innings: 1, over_number: 4, is_legal: true },
    ];
    const open = getNextOpenOver(balls, 1, 20);
    expect(open.currentOverStarted).toBe(true);
    expect(open.nextOpenOver).toBe(5);
    expect(formatOverRange(open.nextOpenOver!)).toBe('4.0–4.6');
  });

  it('maps backend prediction points to exact outcome labels', () => {
    expect(getPredictionOutcomeLabel(scorePrediction('6-10', '6-10'))).toBe('Correct');
    expect(getPredictionOutcomeLabel(scorePrediction('0-5', '6-10'))).toBe('Adjacent');
    expect(getPredictionOutcomeLabel(scorePrediction('0-5', '11+'))).toBe('Incorrect');
    expect(getPredictionOutcomeLabel(10)).toBe('Correct');
    expect(getPredictionOutcomeLabel(3)).toBe('Adjacent');
    expect(getPredictionOutcomeLabel(0)).toBe('Incorrect');
  });
});
