import { describe, expect, it } from 'vitest';

import { createLocalProvider } from '@/lib/data/local';
import { MAX_WHATIF_SKILLS, simulateWhatIf, WhatIfError } from '@/lib/analysis/whatif';

const provider = createLocalProvider();

async function idOf(key: string): Promise<string> {
  const skills = await provider.listSkills();
  const skill = skills.find((s) => s.key === key);
  if (!skill) throw new Error(`seed skill missing: ${key}`);
  return skill.id;
}

async function baseline() {
  return {
    mappedSkills: [
      { skillId: await idOf('python'), proficiency: 3 as const },
      { skillId: await idOf('sql'), proficiency: 2 as const },
    ].map((s) => ({
      ...s,
      skillKey: '',
      name: '',
      nameBn: null,
      category: null,
      matchSimilarity: 1,
      matchMethod: 'exact',
      evidence: null,
    })),
  };
}

describe('what-if simulator', () => {
  it('is deterministic: the same input always gives the same result', async () => {
    const base = await baseline();
    const add = [await idOf('pandas')];
    const a = await simulateWhatIf(base, provider, add, 1);
    const b = await simulateWhatIf(base, provider, add, 1);
    expect(a).toEqual(b);
  });

  it('reports delta as exactly after minus before', async () => {
    const base = await baseline();
    const out = await simulateWhatIf(base, provider, [await idOf('pandas')], 2);
    expect(out.before.overall).not.toBeNull();
    expect(out.after.overall).not.toBeNull();
    const expected = Math.round(((out.after.overall as number) - (out.before.overall as number)) * 10) / 10;
    expect(out.delta).toBeCloseTo(expected, 1);
  });

  it('lists each added skill with its own score and quadrant', async () => {
    const base = await baseline();
    const pandas = await idOf('pandas');
    const out = await simulateWhatIf(base, provider, [pandas], 1);
    expect(out.added).toHaveLength(1);
    expect(out.added[0]?.skillId).toBe(pandas);
    expect(['invest', 'adapt', 'niche', 'transition']).toContain(out.added[0]?.quadrant);
    expect(out.level).toBe(1);
  });

  it('ignores skills already in the profile, unknown ids and duplicates', async () => {
    const base = await baseline();
    const python = await idOf('python');
    const pandas = await idOf('pandas');
    const unknown = '00000000-0000-4000-8000-000000000000';
    const out = await simulateWhatIf(base, provider, [python, unknown, pandas, pandas], 1);
    expect(out.added.map((s) => s.skillId)).toEqual([pandas]);
    expect(out.ignored).toEqual(expect.arrayContaining([python, unknown]));
  });

  it('refuses when nothing valid is left to add', async () => {
    const base = await baseline();
    await expect(simulateWhatIf(base, provider, [await idOf('python')], 1)).rejects.toMatchObject({
      name: 'WhatIfError',
      code: 'no-valid-skills',
    });
  });

  it('refuses when the analysis has no scored skills', async () => {
    await expect(
      simulateWhatIf({ mappedSkills: [] }, provider, [await idOf('pandas')], 1),
    ).rejects.toBeInstanceOf(WhatIfError);
  });

  it('raises the fit with the target role when a required skill is added', async () => {
    const base = await baseline();
    const occupations = await provider.listOccupations();
    const baseIds = base.mappedSkills.map((s) => s.skillId);
    // Find a role that needs at least one skill the profile lacks.
    for (const occupation of occupations) {
      const links = await provider.getOccupationSkills(occupation.id);
      const missing = links.find((l) => l.importance >= 0.5 && !baseIds.includes(l.skillId));
      if (!missing) continue;
      const out = await simulateWhatIf(
        { ...base, target: { occupationId: occupation.id, title: occupation.title, titleBn: null, autoPicked: false } },
        provider,
        [missing.skillId],
        1,
      );
      expect(out.roleFit).not.toBeNull();
      expect(out.roleFit!.after).toBeGreaterThan(out.roleFit!.before);
      return;
    }
    throw new Error('no suitable occupation found in the seed data');
  });

  it('has no role fit when there is no target role', async () => {
    const base = await baseline();
    const out = await simulateWhatIf(base, provider, [await idOf('pandas')], 1);
    expect(out.roleFit).toBeNull();
  });

  it('never adds more than the limit', async () => {
    const base = await baseline();
    const skills = (await provider.listSkills()).slice(0, 40);
    const existing = new Set(base.mappedSkills.map((s) => s.skillId));
    const ids = skills.map((s) => s.id).filter((id) => !existing.has(id));
    const out = await simulateWhatIf(base, provider, ids, 1);
    expect(out.added.length).toBeLessThanOrEqual(MAX_WHATIF_SKILLS);
  });

  it('does not change the baseline score of the profile', async () => {
    const base = await baseline();
    const one = await simulateWhatIf(base, provider, [await idOf('pandas')], 1);
    const two = await simulateWhatIf(base, provider, [await idOf('typescript')], 2);
    expect(one.before).toEqual(two.before);
  });
});
