'use client';

import { ArrowRight, FlaskConical } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { fetchWithRestore } from '@/lib/client-results';
import type { WhatIfResult } from '@/lib/analysis/whatif';

const MAX_SKILLS = 5;

export interface WhatIfCandidate {
  skillId: string;
  name: string;
  nameBn: string | null;
}

/**
 * "What if I learn these skills?" It calls the deterministic scoring engine
 * again with the chosen skills added. No model is involved.
 */
export function WhatIf({
  analysisId,
  candidates,
}: {
  analysisId: string;
  candidates: WhatIfCandidate[];
}) {
  const t = useTranslations('results');
  const tQuadrant = useTranslations('quadrant');
  const locale = useLocale();

  const [selected, setSelected] = useState<string[]>(() =>
    candidates.slice(0, 2).map((c) => c.skillId),
  );
  const [level, setLevel] = useState<1 | 2>(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<WhatIfResult | null>(null);

  const label = (item: { name: string; nameBn: string | null }) =>
    locale === 'bn' && item.nameBn ? item.nameBn : item.name;

  function toggle(skillId: string) {
    setResult(null);
    setSelected((current) => {
      if (current.includes(skillId)) return current.filter((id) => id !== skillId);
      if (current.length >= MAX_SKILLS) return current;
      return [...current, skillId];
    });
  }

  async function run() {
    if (selected.length === 0) {
      setError(t('whatIfSelectOne'));
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await fetchWithRestore(analysisId, `/api/analysis/${analysisId}/whatif`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ skillIds: selected, level }),
      });
      if (!response.ok) throw new Error('Request failed');
      setResult((await response.json()) as WhatIfResult);
    } catch {
      setError(t('whatIfError'));
    } finally {
      setLoading(false);
    }
  }

  const fitBefore = result?.roleFit ? Math.round(result.roleFit.before * 100) : 0;
  const fitAfter = result?.roleFit ? Math.round(result.roleFit.after * 100) : 0;
  const roleTitle = result?.roleFit
    ? locale === 'bn' && result.roleFit.titleBn
      ? result.roleFit.titleBn
      : result.roleFit.title
    : '';

  return (
    <div className="space-y-5 rounded-xl border border-border bg-card p-5">
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        {t('whatIfHint')}
      </p>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('whatIfPick')}</legend>
        <div className="flex flex-wrap gap-2">
          {candidates.map((candidate) => {
            const checked = selected.includes(candidate.skillId);
            const blocked = !checked && selected.length >= MAX_SKILLS;
            return (
              <label
                key={candidate.skillId}
                className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                  checked ? 'border-accent bg-accent/10' : 'border-border hover:bg-secondary/40'
                } ${blocked ? 'cursor-not-allowed opacity-50' : ''}`}
              >
                <input
                  type="checkbox"
                  className="size-4 accent-[hsl(var(--accent))]"
                  checked={checked}
                  disabled={blocked}
                  onChange={() => toggle(candidate.skillId)}
                />
                {label(candidate)}
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('whatIfLevelLabel')}</legend>
        <div className="flex flex-wrap gap-4 text-sm">
          {([1, 2] as const).map((value) => (
            <label key={value} className="flex cursor-pointer items-center gap-2">
              <input
                type="radio"
                name="whatif-level"
                className="size-4 accent-[hsl(var(--accent))]"
                checked={level === value}
                onChange={() => {
                  setLevel(value);
                  setResult(null);
                }}
              />
              {t(value === 1 ? 'proficiency1' : 'proficiency2')}
            </label>
          ))}
        </div>
      </fieldset>

      <Button onClick={run} disabled={loading || selected.length === 0}>
        {loading ? t('whatIfCalculating') : t('whatIfCalculate')}
      </Button>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}

      {result ? (
        <div className="space-y-5 border-t border-border pt-5" aria-live="polite">
          {result.roleFit ? (
            <div className="space-y-2">
              <p className="text-sm font-medium">{t('whatIfFit', { role: roleTitle })}</p>
              <div className="flex items-center gap-3 text-sm tabular-nums">
                <span className="text-muted-foreground">{fitBefore}%</span>
                <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="text-lg font-semibold">{fitAfter}%</span>
              </div>
              <Progress value={fitAfter} />
            </div>
          ) : null}

          {result.before.overall !== null && result.after.overall !== null ? (
            <div className="space-y-1">
              <p className="text-sm font-medium">{t('whatIfOverall')}</p>
              <div className="flex items-center gap-3 text-sm tabular-nums">
                <span className="text-muted-foreground">{result.before.overall.toFixed(1)}</span>
                <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="text-lg font-semibold">{result.after.overall.toFixed(1)}</span>
                {result.delta !== null ? (
                  <Badge variant="outline">
                    {result.delta > 0 ? '+' : ''}
                    {result.delta.toFixed(1)}
                  </Badge>
                ) : null}
              </div>
              {result.delta !== null && result.delta < 0 ? (
                <p className="text-xs text-muted-foreground">{t('whatIfAverageNote')}</p>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-2">
            <p className="text-sm font-medium">{t('whatIfNewSkills')}</p>
            <ul className="space-y-2">
              {result.added.map((skill) => (
                <li
                  key={skill.skillId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm"
                >
                  <span className="font-medium">{label(skill)}</span>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="tabular-nums">{skill.score.toFixed(1)}</span>
                    <Badge variant="secondary">{tQuadrant(skill.quadrant)}</Badge>
                    {skill.countedInOverall ? null : (
                      <span title={t('whatIfNotCounted')}>· {t('whatIfNotCounted')}</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <p className="text-xs text-muted-foreground">{t('whatIfDisclaimer')}</p>
        </div>
      ) : null}
    </div>
  );
}
