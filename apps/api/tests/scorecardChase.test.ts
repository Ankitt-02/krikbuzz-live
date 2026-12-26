import { describe, expect, it } from 'vitest';
import {
  applyBallToScoreboard,
  buildChaseSummary,
  buildMatchScoreboard,
  reconcileScoreboardSnapshot,
  type BallRecord,
  type InningsRecord,
  type MatchRecord,
} from '@krikbuzz/shared';

function makeMatch(overrides: Partial<MatchRecord> = {}): MatchRecord {
  return {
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
    cycle_number: 2,
    current_innings: 2,
    last_seq: 205,
    winner_text: null,
    simulator_enabled: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

function makeInnings(overrides: Partial<InningsRecord> & Pick<InningsRecord, 'innings_number'>): InningsRecord {
  return {
    id: `inn-${overrides.cycle_number ?? 2}-${overrides.innings_number}`,
    match_id: 'demo',
    cycle_number: 2,
    batting_team: overrides.innings_number === 1 ? 'Mumbai Mavericks' : 'Bengaluru Strikers',
    bowling_team: overrides.innings_number === 1 ? 'Bengaluru Strikers' : 'Mumbai Mavericks',
    total_runs: 0,
    wickets: 0,
    legal_balls: 0,
    extras: 0,
    target_runs: overrides.innings_number === 2 ? 194 : null,
    status: overrides.innings_number === 1 ? 'completed' : 'in_progress',
    summary: null,
    ...overrides,
  };
}

function makeBall(
  overrides: Partial<BallRecord> & Pick<BallRecord, 'seq' | 'innings' | 'over_number' | 'ball_number'>
): BallRecord {
  const isInn1 = overrides.innings === 1;
  return {
    id: `b-${overrides.cycle_number ?? 2}-${overrides.seq}`,
    match_id: 'demo',
    cycle_number: 2,
    runs: 0,
    batter_runs: 0,
    extra_runs: 0,
    extra_type: 'none',
    is_legal: true,
    is_wicket: false,
    wicket_type: null,
    dismissed_batter: null,
    striker_name: isInn1 ? 'R. Sharma' : 'F. du Plessis',
    non_striker_name: isInn1 ? 'I. Kishan' : 'V. Kohli',
    bowler_name: isInn1 ? 'M. Siraj' : 'J. Bumrah',
    batting_team: isInn1 ? 'Mumbai Mavericks' : 'Bengaluru Strikers',
    bowling_team: isInn1 ? 'Bengaluru Strikers' : 'Mumbai Mavericks',
    event_label: '0',
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

/** Builds a completed 20.0-over innings 1 of 193/3 cleanly. */
function buildInnings1Balls(): BallRecord[] {
  const balls: BallRecord[] = [];
  let seq = 101;
  for (let over = 1; over <= 20; over += 1) {
    for (let ball = 1; ball <= 6; ball += 1) {
      // Total 193: first 19 overs score 10 each (190), 20th over scores 3
      let runs = 0;
      let isWicket = false;
      let dismissed: string | null = null;
      if (over <= 19) {
        runs = ball === 1 ? 4 : ball === 2 ? 4 : ball === 3 ? 2 : 0;
      } else {
        runs = ball <= 3 ? 1 : 0;
      }
      if (over === 5 && ball === 6) {
        isWicket = true;
        runs = 0;
        dismissed = 'I. Kishan';
      } else if (over === 10 && ball === 6) {
        isWicket = true;
        runs = 0;
        dismissed = 'S. Yadav';
      } else if (over === 15 && ball === 6) {
        isWicket = true;
        runs = 0;
        dismissed = 'T. Varma';
      }
      balls.push(
        makeBall({
          seq,
          innings: 1,
          over_number: over,
          ball_number: ball,
          runs,
          batter_runs: runs,
          is_wicket: isWicket,
          wicket_type: isWicket ? 'bowled' : null,
          dismissed_batter: dismissed,
          striker_name: dismissed ?? 'R. Sharma',
          non_striker_name: dismissed ? 'R. Sharma' : 'H. Pandya',
          event_label: isWicket ? 'W' : String(runs),
        })
      );
      seq += 1;
    }
  }
  return balls;
}

describe('Fix 04F — Complete innings scorecard, chase summary, and active striker', () => {
  it('preserves both innings in ascending order, excludes prior cycles, and survives reload/reconnect', () => {
    const inn1Balls = buildInnings1Balls();
    const inn2Balls: BallRecord[] = [
      makeBall({ seq: 221, innings: 1, cycle_number: 1, over_number: 1, ball_number: 1, runs: 6, batter_runs: 6 }),
      makeBall({ seq: 222, innings: 2, over_number: 1, ball_number: 1, runs: 4, batter_runs: 4, event_label: '4' }),
      makeBall({ seq: 223, innings: 2, over_number: 1, ball_number: 2, runs: 2, batter_runs: 2, event_label: '2' }),
    ];

    // Intentionally supply innings records reversed AND include an earlier cycle record
    const inningsRecords: InningsRecord[] = [
      makeInnings({ cycle_number: 2, innings_number: 2, target_runs: 194, status: 'in_progress' }),
      makeInnings({ cycle_number: 1, innings_number: 1, total_runs: 99, status: 'completed' }),
      makeInnings({ cycle_number: 2, innings_number: 1, status: 'completed' }),
    ];

    const match = makeMatch({ cycle_number: 2, current_innings: 2, last_seq: 223 });
    const board = buildMatchScoreboard(match, inningsRecords, [...inn1Balls, ...inn2Balls]);

    // Excluded cycle 1 and ordered 1 -> 2
    expect(board.innings.map((i) => i.inningsNumber)).toEqual([1, 2]);
    expect(board.innings[0].battingTeam).toBe('Mumbai Mavericks');
    expect(board.innings[0].overs).toBe('20.0');
    expect(board.innings[0].status).toBe('completed');
    expect(board.innings[0].currentStriker).toBeNull();
    expect(board.innings[1].totalRuns).toBe(6);

    // First innings remains intact after live second-innings delivery arrives
    const nextBall = makeBall({
      seq: 224,
      innings: 2,
      over_number: 1,
      ball_number: 3,
      runs: 1,
      batter_runs: 1,
      event_label: '1',
    });
    const afterLiveBall = applyBallToScoreboard(board, nextBall);
    expect(afterLiveBall.innings.map((i) => i.inningsNumber)).toEqual([1, 2]);
    expect(afterLiveBall.innings[0].totalRuns).toBe(board.innings[0].totalRuns);
    expect(afterLiveBall.innings[0].wickets).toBe(board.innings[0].wickets);
    expect(afterLiveBall.innings[1].totalRuns).toBe(7);

    // Reload / reconnection snapshot preserves both innings cleanly
    const reloaded = buildMatchScoreboard(
      makeMatch({ cycle_number: 2, current_innings: 2, last_seq: 224 }),
      inningsRecords,
      [...inn1Balls, ...inn2Balls, nextBall]
    );
    const reconciled = reconcileScoreboardSnapshot(afterLiveBall, reloaded);
    expect(reconciled.innings.map((i) => i.inningsNumber)).toEqual([1, 2]);
    expect(reconciled.innings[0].totalRuns).toBe(board.innings[0].totalRuns);
    expect(reconciled.innings[1].totalRuns).toBe(7);
  });

  it('computes live chase summary accurately including wides, no-balls, innings break, and completed results', () => {
    const inn1Balls = [
      makeBall({ seq: 1, innings: 1, over_number: 1, ball_number: 1, runs: 6, batter_runs: 6 }),
      makeBall({ seq: 2, innings: 1, over_number: 1, ball_number: 2, runs: 4, batter_runs: 4 }),
    ];

    // 1. Innings break before first ball of chase
    const breakMatch = makeMatch({
      status: 'innings_break',
      current_innings: 2,
      last_seq: 2,
      overs_per_innings: 20,
    });
    const breakBoard = buildMatchScoreboard(
      breakMatch,
      [
        makeInnings({ innings_number: 1, total_runs: 193, wickets: 3, legal_balls: 120, status: 'completed' }),
        makeInnings({ innings_number: 2, target_runs: 194, status: 'in_progress' }),
      ],
      buildInnings1Balls()
    );
    const breakSummary = buildChaseSummary(breakBoard.match, breakBoard.innings);
    expect(breakSummary).toMatchObject({
      kind: 'innings_break',
      chasingTeam: 'Bengaluru Strikers',
      targetRuns: 194,
      totalBalls: 120,
    });

    // 2. Live chase: 6 runs in 0.5 overs (5 legal balls) => 188 required off 115 balls
    const inn1Real = buildInnings1Balls();
    const inn1RealRuns = inn1Real.reduce((s, b) => s + b.runs, 0);
    const expectedTarget = inn1RealRuns + 1;
    const chaseBalls: BallRecord[] = [
      makeBall({ seq: 221, innings: 2, over_number: 1, ball_number: 1, runs: 2, batter_runs: 2, event_label: '2' }),
      makeBall({ seq: 222, innings: 2, over_number: 1, ball_number: 2, runs: 0, batter_runs: 0, event_label: '0' }),
      makeBall({ seq: 223, innings: 2, over_number: 1, ball_number: 3, runs: 4, batter_runs: 4, event_label: '4' }),
      makeBall({ seq: 224, innings: 2, over_number: 1, ball_number: 4, runs: 0, batter_runs: 0, event_label: '0' }),
      makeBall({ seq: 225, innings: 2, over_number: 1, ball_number: 5, runs: 0, batter_runs: 0, event_label: '0' }),
    ];
    let board = buildMatchScoreboard(
      makeMatch({ status: 'live', current_innings: 2, last_seq: 225 }),
      [
        makeInnings({ innings_number: 1, status: 'completed' }),
        makeInnings({ innings_number: 2, target_runs: expectedTarget, status: 'in_progress' }),
      ],
      [...inn1Real, ...chaseBalls]
    );
    let liveSummary = buildChaseSummary(board.match, board.innings);
    expect(liveSummary).toMatchObject({
      kind: 'live_chase',
      targetRuns: expectedTarget,
      currentRuns: 6,
      runsRequired: expectedTarget - 6,
      ballsRemaining: 115,
      legalBalls: 5,
    });

    // 3. Wide does NOT decrement ballsRemaining; reduces runsRequired by extra runs
    board = applyBallToScoreboard(
      board,
      makeBall({
        seq: 226,
        innings: 2,
        over_number: 1,
        ball_number: 5,
        runs: 2,
        batter_runs: 0,
        extra_runs: 2,
        extra_type: 'wide',
        is_legal: false,
        event_label: 'Wd+1',
      })
    );
    liveSummary = buildChaseSummary(board.match, board.innings);
    expect(liveSummary).toMatchObject({
      kind: 'live_chase',
      currentRuns: 8,
      runsRequired: expectedTarget - 8,
      ballsRemaining: 115,
    });

    // 4. No-ball does NOT decrement ballsRemaining; reduces runsRequired by total team runs
    board = applyBallToScoreboard(
      board,
      makeBall({
        seq: 227,
        innings: 2,
        over_number: 1,
        ball_number: 5,
        runs: 5,
        batter_runs: 4,
        extra_runs: 1,
        extra_type: 'noball',
        is_legal: false,
        event_label: 'Nb+4',
      })
    );
    liveSummary = buildChaseSummary(board.match, board.innings);
    expect(liveSummary).toMatchObject({
      kind: 'live_chase',
      currentRuns: 13,
      runsRequired: expectedTarget - 13,
      ballsRemaining: 115,
    });

    // 5. Completed states: target reached, all-out defence, full-overs defence, tie
    const wonBoard = buildMatchScoreboard(
      makeMatch({
        status: 'completed',
        current_innings: 2,
        winner_text: 'Bengaluru Strikers won by 10 wickets',
      }),
      [makeInnings({ innings_number: 1 }), makeInnings({ innings_number: 2, target_runs: 11, status: 'completed' })],
      inn1Balls
    );
    expect(buildChaseSummary(wonBoard.match, wonBoard.innings)).toMatchObject({
      kind: 'completed',
      isTie: false,
      label: 'Bengaluru Strikers won by 10 wickets',
    });

    const allOutBoard = buildMatchScoreboard(
      makeMatch({
        status: 'completed',
        current_innings: 2,
        winner_text: 'Mumbai Mavericks won by 12 runs',
      }),
      [makeInnings({ innings_number: 1 }), makeInnings({ innings_number: 2, target_runs: 11, status: 'completed' })],
      inn1Balls
    );
    expect(buildChaseSummary(allOutBoard.match, allOutBoard.innings)).toMatchObject({
      kind: 'completed',
      isTie: false,
      label: 'Mumbai Mavericks won by 12 runs',
    });

    const tieBoard = buildMatchScoreboard(
      makeMatch({
        status: 'completed',
        current_innings: 2,
        winner_text: 'Match tied',
      }),
      [makeInnings({ innings_number: 1 }), makeInnings({ innings_number: 2, target_runs: 11, status: 'completed' })],
      inn1Balls
    );
    expect(buildChaseSummary(tieBoard.match, tieBoard.innings)).toMatchObject({
      kind: 'completed',
      isTie: true,
      label: 'MATCH TIED',
    });
  });

  it('tracks authoritative currentStriker across dot, single, end-of-over, wicket replacement, and completion', () => {
    const base = buildMatchScoreboard(
      makeMatch({ current_innings: 1, status: 'live', last_seq: 0 }),
      [makeInnings({ innings_number: 1, status: 'in_progress', target_runs: null })],
      []
    );

    // Ball 1: Dot -> striker remains F. du Plessis
    let s = applyBallToScoreboard(
      base,
      makeBall({
        seq: 1,
        innings: 1,
        over_number: 1,
        ball_number: 1,
        runs: 0,
        batter_runs: 0,
        striker_name: 'F. du Plessis',
        non_striker_name: 'V. Kohli',
      })
    );
    expect(s.innings[0].currentStriker).toBe('F. du Plessis');

    // Ball 2: Single -> striker moves to V. Kohli
    s = applyBallToScoreboard(
      s,
      makeBall({
        seq: 2,
        innings: 1,
        over_number: 1,
        ball_number: 2,
        runs: 1,
        batter_runs: 1,
        striker_name: 'F. du Plessis',
        non_striker_name: 'V. Kohli',
        event_label: '1',
      })
    );
    expect(s.innings[0].currentStriker).toBe('V. Kohli');

    // Balls 3-5: Dot balls
    for (let i = 3; i <= 5; i += 1) {
      s = applyBallToScoreboard(
        s,
        makeBall({
          seq: i,
          innings: 1,
          over_number: 1,
          ball_number: i,
          striker_name: 'V. Kohli',
          non_striker_name: 'F. du Plessis',
        })
      );
    }

    // Ball 6: Dot on final ball of over -> end-of-over swap moves strike to F. du Plessis
    const ball6 = makeBall({
      seq: 6,
      innings: 1,
      over_number: 1,
      ball_number: 6,
      striker_name: 'V. Kohli',
      non_striker_name: 'F. du Plessis',
    });
    s = applyBallToScoreboard(s, ball6);
    expect(s.innings[0].currentStriker).toBe('F. du Plessis');

    // Ball 7: Wicket of F. du Plessis -> dismissed batter is NEVER currentStriker
    const ball7 = makeBall({
      seq: 7,
      innings: 1,
      over_number: 2,
      ball_number: 1,
      is_wicket: true,
      wicket_type: 'caught',
      dismissed_batter: 'F. du Plessis',
      striker_name: 'F. du Plessis',
      non_striker_name: 'V. Kohli',
      event_label: 'W',
    });
    s = applyBallToScoreboard(s, ball7);
    expect(s.innings[0].currentStriker).not.toBe('F. du Plessis');
    expect(s.innings[0].currentStriker).toBeNull();

    // Ball 8: Incoming batter R. Patidar faces next delivery -> currentStriker is R. Patidar
    const ball8 = makeBall({
      seq: 8,
      innings: 1,
      over_number: 2,
      ball_number: 2,
      runs: 0,
      striker_name: 'R. Patidar',
      non_striker_name: 'V. Kohli',
    });
    s = applyBallToScoreboard(s, ball8);
    expect(s.innings[0].currentStriker).toBe('R. Patidar');

    // Reconstruction parity check
    const rebuilt = buildMatchScoreboard(
      makeMatch({ current_innings: 1, status: 'live', last_seq: 8 }),
      [makeInnings({ innings_number: 1, status: 'in_progress', target_runs: null })],
      s.recentBalls.slice().sort((a, b) => a.seq - b.seq)
    );
    expect(rebuilt.innings[0].currentStriker).toBe('R. Patidar');

    // Completed innings -> currentStriker is null
    const completed = buildMatchScoreboard(
      makeMatch({ current_innings: 2, status: 'completed', winner_text: 'Match tied', last_seq: 8 }),
      [makeInnings({ innings_number: 1, status: 'completed', target_runs: null })],
      s.recentBalls.slice().sort((a, b) => a.seq - b.seq)
    );
    expect(completed.innings[0].currentStriker).toBeNull();
  });
});
