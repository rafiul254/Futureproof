import { round } from '@/lib/math';
import type { DataProvider } from '@/lib/data/types';
import {
  computeScore,
  type Confidence,
  type Proficiency,
  type ScoreResult,
} from '@/lib/scoring/score';
import type { Quadrant } from '@/lib/scoring/config';

import type { AnalysisResult } from './analyze';
import { analyzeGap, metricsFromBreakdowns } from './gap';

// No 'server-only' guard on purpose: the function takes its data provider as an
// argument, so it is plain, testable maths over the same scoring engine the
// results page uses.

/**
 * "What if I learn these skills?"
 *
 * Re-runs the SAME deterministic scoring engine with extra skills added at an
 * assumed proficiency, and reports the difference. Nothing here calls a model.
 * The result is a what-if estimate under stated assumptions, not a promise.
 */

export const MAX_WHATIF_SKILLS = 5;
export type WhatIfLevel = 1 | 2;

export class WhatIfError extends Error {
  constructor(
    message: string,
    readonly code: 'no-valid-skills' | 'no-baseline',
  ) {
    super(message);
    this.name = 'WhatIfError';
  }
}

export interface WhatIfSkill {
  skillId: string;
  name: string;
  nameBn: string | null;
  score: number;
  demand: number;
  resilience: number;
  quadrant: Quadrant;
  confidence: Confidence;
  /** False when the skill has too little data to count toward the overall score. */
  countedInOverall: boolean;
}

export interface WhatIfSnapshot {
  overall: number | null;
  confidence: Confidence;
  quadrantCounts: Record<Quadrant, number>;
}

export interface WhatIfRoleFit {
  occupationId: string;
  title: string;
  titleBn: string | null;
  /** Importance-weighted share (0..1) of the role's required skills the person has. */
  before: number;
  after: number;
}

export interface WhatIfResult {
  level: WhatIfLevel;
  /** How close the profile gets to the target role. Null when there is no target role. */
  roleFit: WhatIfRoleFit | null;
  before: WhatIfSnapshot;
  after: WhatIfSnapshot;
  /** after - before, in score points; null when either side has no score. */
  delta: number | null;
  added: WhatIfSkill[];
  /** Requested ids that were ignored (already in the profile, unknown, or over the limit). */
  ignored: string[];
}

async function scoreSkills(
  provider: DataProvider,
  userSkills: Array<{ skillId: string; proficiency: Proficiency }>,
): Promise<ScoreResult> {
  const ids = userSkills.map((s) => s.skillId);
  const [demand, evidence] = await Promise.all([
    provider.getAllDemand(),
    provider.getTasksForSkills(ids),
  ]);

  return computeScore({
    userSkills,
    demand: demand.map((d) => ({
      skillId: d.skillId,
      count30d: d.count30d,
      countPrev30d: d.countPrev30d,
    })),
    tasks: evidence.map((e) => ({
      id: e.task.id,
      skillId: e.skillId,
      description: e.task.description,
      importance: e.task.importance,
      aiExposure: e.task.aiExposure,
      exposureMethod: e.task.exposureMethod,
      exposureConfidence: e.task.exposureConfidence,
    })),
  });
}

function snapshot(score: ScoreResult): WhatIfSnapshot {
  return {
    overall: score.overall,
    confidence: score.overallConfidence,
    quadrantCounts: score.quadrantCounts,
  };
}

export async function simulateWhatIf(
  result: Pick<AnalysisResult, 'mappedSkills'> & { target?: AnalysisResult['target'] },
  provider: DataProvider,
  requestedSkillIds: string[],
  level: WhatIfLevel,
): Promise<WhatIfResult> {
  if (result.mappedSkills.length === 0) {
    throw new WhatIfError('This analysis has no scored skills to build on.', 'no-baseline');
  }

  const skills = await provider.listSkills();
  const skillsById = new Map(skills.map((s) => [s.id, s]));
  const existing = new Set(result.mappedSkills.map((s) => s.skillId));

  const additions: string[] = [];
  const ignored: string[] = [];
  for (const id of requestedSkillIds) {
    const valid = skillsById.has(id) && !existing.has(id) && !additions.includes(id);
    if (valid && additions.length < MAX_WHATIF_SKILLS) additions.push(id);
    else ignored.push(id);
  }

  if (additions.length === 0) {
    throw new WhatIfError('None of the selected skills can be added.', 'no-valid-skills');
  }

  const base = result.mappedSkills.map((s) => ({
    skillId: s.skillId,
    proficiency: s.proficiency,
  }));

  // Both sides are computed now, from the same data, so the difference is
  // purely the effect of the added skills and never of a data refresh.
  const [before, after] = await Promise.all([
    scoreSkills(provider, base),
    scoreSkills(provider, [...base, ...additions.map((skillId) => ({ skillId, proficiency: level }))]),
  ]);

  const breakdownById = new Map(after.skills.map((s) => [s.skillId, s]));
  const added: WhatIfSkill[] = [];
  for (const skillId of additions) {
    const breakdown = breakdownById.get(skillId);
    const skill = skillsById.get(skillId);
    if (!breakdown || !skill) continue;
    added.push({
      skillId,
      name: skill.name,
      nameBn: skill.nameBn,
      score: breakdown.score,
      demand: breakdown.demand.value,
      resilience: breakdown.resilience,
      quadrant: breakdown.quadrant,
      confidence: breakdown.confidence,
      countedInOverall: breakdown.includedInOverall,
    });
  }

  let roleFit: WhatIfRoleFit | null = null;
  const targetId = result.target?.occupationId ?? null;
  const occupation = targetId ? await provider.getOccupation(targetId) : null;
  if (occupation) {
    // Same demand/resilience metrics on both sides, so only the skill set differs.
    const metrics = metricsFromBreakdowns(after.skills);
    const beforeIds = base.map((s) => s.skillId);
    const [gapBefore, gapAfter] = await Promise.all([
      analyzeGap(provider, occupation, beforeIds, metrics, skillsById),
      analyzeGap(provider, occupation, [...beforeIds, ...additions], metrics, skillsById),
    ]);
    roleFit = {
      occupationId: occupation.id,
      title: occupation.title,
      titleBn: occupation.titleBn,
      before: gapBefore.coverage,
      after: gapAfter.coverage,
    };
  }

  const delta =
    before.overall !== null && after.overall !== null
      ? round(after.overall - before.overall, 1)
      : null;

  return {
    level,
    roleFit,
    before: snapshot(before),
    after: snapshot(after),
    delta,
    added,
    ignored,
  };
}
