import type { WicketType } from '@krikbuzz/shared';

export type BattingRole = 'opener' | 'anchor' | 'aggressor' | 'finisher' | 'tailender';
export type BowlingStyle = 'pace' | 'spin';
export type BowlingRole =
  | 'powerplay'
  | 'middle'
  | 'death'
  | 'strike'
  | 'economical'
  | 'all_rounder'
  | 'part_time';

export interface PlayerProfile {
  id: string;
  name: string;
  battingRole: BattingRole;
  /** Batting capability on a 0.0–1.0 scale */
  battingSkill: number;
  bowlingStyle?: BowlingStyle;
  /** Bowling capability on a 0.0–1.0 scale */
  bowlingSkill?: number;
  bowlingRole?: BowlingRole;
}

export interface BattingRoleModifiers {
  boundaryMult: number;
  sixMult: number;
  rotationMult: number;
  dotMult: number;
  wicketMult: number;
}

export interface BowlingStyleProfile {
  wideProb: number;
  noBallProb: number;
  boundaryMult: number;
  wicketMult: number;
  dismissalWeights: Record<WicketType, number>;
}

export const BATTING_ROLE_MODIFIERS: Record<BattingRole, BattingRoleModifiers> = {
  opener: {
    boundaryMult: 1.05,
    sixMult: 1.0,
    rotationMult: 1.05,
    dotMult: 0.95,
    wicketMult: 0.95,
  },
  anchor: {
    boundaryMult: 0.72,
    sixMult: 0.55,
    rotationMult: 1.28,
    dotMult: 0.95,
    wicketMult: 0.72,
  },
  aggressor: {
    boundaryMult: 1.4,
    sixMult: 1.55,
    rotationMult: 0.88,
    dotMult: 1.05,
    wicketMult: 1.32,
  },
  finisher: {
    boundaryMult: 1.28,
    sixMult: 1.45,
    rotationMult: 0.95,
    dotMult: 0.96,
    wicketMult: 1.18,
  },
  tailender: {
    boundaryMult: 0.38,
    sixMult: 0.25,
    rotationMult: 0.72,
    dotMult: 1.55,
    wicketMult: 1.95,
  },
};

export const BOWLING_STYLE_PROFILES: Record<BowlingStyle, BowlingStyleProfile> = {
  pace: {
    wideProb: 0.042,
    noBallProb: 0.018,
    boundaryMult: 1.04,
    wicketMult: 1.05,
    // Stumping is very rare (not impossible) against pace
    dismissalWeights: {
      caught: 0.52,
      bowled: 0.24,
      lbw: 0.14,
      run_out: 0.08,
      stumped: 0.02,
    },
  },
  spin: {
    wideProb: 0.03,
    noBallProb: 0.008,
    boundaryMult: 0.94,
    wicketMult: 0.98,
    // Stumping is substantially more likely against spin
    dismissalWeights: {
      caught: 0.38,
      bowled: 0.16,
      lbw: 0.18,
      run_out: 0.08,
      stumped: 0.2,
    },
  },
};

export const TEAM_PLAYER_PROFILES: Record<string, { batters: PlayerProfile[]; bowlers: PlayerProfile[] }> = {
  'Mumbai Mavericks': {
    batters: [
      { id: 'mum-r-sharma', name: 'R. Sharma', battingRole: 'opener', battingSkill: 0.88 },
      { id: 'mum-i-kishan', name: 'I. Kishan', battingRole: 'opener', battingSkill: 0.8 },
      { id: 'mum-s-yadav', name: 'S. Yadav', battingRole: 'aggressor', battingSkill: 0.92 },
      { id: 'mum-t-varma', name: 'T. Varma', battingRole: 'anchor', battingSkill: 0.82, bowlingStyle: 'spin', bowlingSkill: 0.48, bowlingRole: 'part_time' },
      { id: 'mum-h-pandya', name: 'H. Pandya', battingRole: 'finisher', battingSkill: 0.84, bowlingStyle: 'pace', bowlingSkill: 0.72, bowlingRole: 'all_rounder' },
      { id: 'mum-t-david', name: 'T. David', battingRole: 'finisher', battingSkill: 0.78 },
      { id: 'mum-n-wadhera', name: 'N. Wadhera', battingRole: 'anchor', battingSkill: 0.7, bowlingStyle: 'spin', bowlingSkill: 0.44, bowlingRole: 'part_time' },
      { id: 'mum-m-nabi', name: 'M. Nabi', battingRole: 'finisher', battingSkill: 0.62, bowlingStyle: 'spin', bowlingSkill: 0.74, bowlingRole: 'economical' },
      { id: 'mum-g-coetzee', name: 'G. Coetzee', battingRole: 'tailender', battingSkill: 0.35, bowlingStyle: 'pace', bowlingSkill: 0.79, bowlingRole: 'strike' },
      { id: 'mum-j-bumrah', name: 'J. Bumrah', battingRole: 'tailender', battingSkill: 0.22, bowlingStyle: 'pace', bowlingSkill: 0.95, bowlingRole: 'death' },
      { id: 'mum-p-chawla', name: 'P. Chawla', battingRole: 'tailender', battingSkill: 0.28, bowlingStyle: 'spin', bowlingSkill: 0.76, bowlingRole: 'middle' },
    ],
    bowlers: [
      { id: 'mum-j-bumrah', name: 'J. Bumrah', battingRole: 'tailender', battingSkill: 0.22, bowlingStyle: 'pace', bowlingSkill: 0.95, bowlingRole: 'death' },
      { id: 'mum-g-coetzee', name: 'G. Coetzee', battingRole: 'tailender', battingSkill: 0.35, bowlingStyle: 'pace', bowlingSkill: 0.79, bowlingRole: 'strike' },
      { id: 'mum-p-chawla', name: 'P. Chawla', battingRole: 'tailender', battingSkill: 0.28, bowlingStyle: 'spin', bowlingSkill: 0.76, bowlingRole: 'middle' },
      { id: 'mum-m-nabi', name: 'M. Nabi', battingRole: 'finisher', battingSkill: 0.62, bowlingStyle: 'spin', bowlingSkill: 0.74, bowlingRole: 'economical' },
      { id: 'mum-h-pandya', name: 'H. Pandya', battingRole: 'finisher', battingSkill: 0.84, bowlingStyle: 'pace', bowlingSkill: 0.72, bowlingRole: 'all_rounder' },
      { id: 'mum-t-varma', name: 'T. Varma', battingRole: 'anchor', battingSkill: 0.82, bowlingStyle: 'spin', bowlingSkill: 0.48, bowlingRole: 'part_time' },
      { id: 'mum-n-wadhera', name: 'N. Wadhera', battingRole: 'anchor', battingSkill: 0.7, bowlingStyle: 'spin', bowlingSkill: 0.44, bowlingRole: 'part_time' },
    ],
  },
  'Bengaluru Strikers': {
    batters: [
      { id: 'blr-v-kohli', name: 'V. Kohli', battingRole: 'anchor', battingSkill: 0.93 },
      { id: 'blr-f-du-plessis', name: 'F. du Plessis', battingRole: 'opener', battingSkill: 0.86 },
      { id: 'blr-w-jacks', name: 'W. Jacks', battingRole: 'aggressor', battingSkill: 0.81, bowlingStyle: 'spin', bowlingSkill: 0.52, bowlingRole: 'part_time' },
      { id: 'blr-r-patidar', name: 'R. Patidar', battingRole: 'aggressor', battingSkill: 0.83 },
      { id: 'blr-g-maxwell', name: 'G. Maxwell', battingRole: 'aggressor', battingSkill: 0.84, bowlingStyle: 'spin', bowlingSkill: 0.68, bowlingRole: 'all_rounder' },
      { id: 'blr-c-green', name: 'C. Green', battingRole: 'finisher', battingSkill: 0.79, bowlingStyle: 'pace', bowlingSkill: 0.73, bowlingRole: 'all_rounder' },
      { id: 'blr-d-karthik', name: 'D. Karthik', battingRole: 'finisher', battingSkill: 0.82 },
      { id: 'blr-m-lomror', name: 'M. Lomror', battingRole: 'anchor', battingSkill: 0.68, bowlingStyle: 'spin', bowlingSkill: 0.43, bowlingRole: 'part_time' },
      { id: 'blr-m-siraj', name: 'M. Siraj', battingRole: 'tailender', battingSkill: 0.24, bowlingStyle: 'pace', bowlingSkill: 0.83, bowlingRole: 'powerplay' },
      { id: 'blr-y-dayal', name: 'Y. Dayal', battingRole: 'tailender', battingSkill: 0.2, bowlingStyle: 'pace', bowlingSkill: 0.77, bowlingRole: 'death' },
      { id: 'blr-k-sharma', name: 'K. Sharma', battingRole: 'tailender', battingSkill: 0.26, bowlingStyle: 'spin', bowlingSkill: 0.75, bowlingRole: 'middle' },
    ],
    bowlers: [
      { id: 'blr-m-siraj', name: 'M. Siraj', battingRole: 'tailender', battingSkill: 0.24, bowlingStyle: 'pace', bowlingSkill: 0.83, bowlingRole: 'powerplay' },
      { id: 'blr-y-dayal', name: 'Y. Dayal', battingRole: 'tailender', battingSkill: 0.2, bowlingStyle: 'pace', bowlingSkill: 0.77, bowlingRole: 'death' },
      { id: 'blr-k-sharma', name: 'K. Sharma', battingRole: 'tailender', battingSkill: 0.26, bowlingStyle: 'spin', bowlingSkill: 0.75, bowlingRole: 'middle' },
      { id: 'blr-c-green', name: 'C. Green', battingRole: 'finisher', battingSkill: 0.79, bowlingStyle: 'pace', bowlingSkill: 0.73, bowlingRole: 'all_rounder' },
      { id: 'blr-g-maxwell', name: 'G. Maxwell', battingRole: 'aggressor', battingSkill: 0.84, bowlingStyle: 'spin', bowlingSkill: 0.68, bowlingRole: 'all_rounder' },
      { id: 'blr-w-jacks', name: 'W. Jacks', battingRole: 'aggressor', battingSkill: 0.81, bowlingStyle: 'spin', bowlingSkill: 0.52, bowlingRole: 'part_time' },
      { id: 'blr-m-lomror', name: 'M. Lomror', battingRole: 'anchor', battingSkill: 0.68, bowlingStyle: 'spin', bowlingSkill: 0.43, bowlingRole: 'part_time' },
    ],
  },
};

const PROFILE_BY_ID = new Map<string, PlayerProfile>();
const PROFILE_BY_NAME = new Map<string, PlayerProfile>();

for (const squad of Object.values(TEAM_PLAYER_PROFILES)) {
  for (const player of [...squad.batters, ...squad.bowlers]) {
    PROFILE_BY_ID.set(player.id, player);
    PROFILE_BY_NAME.set(player.name, player);
  }
}

export const DEFAULT_BATTER_PROFILE: PlayerProfile = {
  id: 'default-batter',
  name: 'Batter',
  battingRole: 'opener',
  battingSkill: 0.72,
};

export const DEFAULT_BOWLER_PROFILE: PlayerProfile = {
  id: 'default-bowler',
  name: 'Bowler',
  battingRole: 'tailender',
  battingSkill: 0.25,
  bowlingStyle: 'pace',
  bowlingSkill: 0.75,
};

export function getTeamProfiles(teamName: string): { batters: PlayerProfile[]; bowlers: PlayerProfile[] } {
  return TEAM_PLAYER_PROFILES[teamName] ?? TEAM_PLAYER_PROFILES['Mumbai Mavericks'];
}

export function getBatterProfile(idOrName?: string | null): PlayerProfile {
  if (!idOrName) return DEFAULT_BATTER_PROFILE;
  return PROFILE_BY_ID.get(idOrName) ?? PROFILE_BY_NAME.get(idOrName) ?? DEFAULT_BATTER_PROFILE;
}

export function getBowlerProfile(idOrName?: string | null): PlayerProfile {
  if (!idOrName) return DEFAULT_BOWLER_PROFILE;
  return PROFILE_BY_ID.get(idOrName) ?? PROFILE_BY_NAME.get(idOrName) ?? DEFAULT_BOWLER_PROFILE;
}

/**
 * Deterministic mulberry32 PRNG for reproducible tests and seeded simulations.
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
