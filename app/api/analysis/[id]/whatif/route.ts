import { NextResponse } from 'next/server';

import { getAnalysis } from '@/lib/analysis/store';
import { simulateWhatIf, WhatIfError } from '@/lib/analysis/whatif';
import { firstIssue, whatIfSchema } from '@/lib/api/schemas';
import { getIdentity, ownerKey } from '@/lib/auth/session';
import { getDataProvider } from '@/lib/data';
import { clientKey, rateLimit, RATE_LIMITS } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/analysis/[id]/whatif
 * Body: { skillIds: uuid[], level: 1 | 2 }
 * Re-scores the profile with the chosen skills added. Deterministic: no model call.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();

  const limit = rateLimit(`${clientKey(request, identity.userId)}:whatif`, RATE_LIMITS.whatif);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a moment.' },
      { status: 429, headers: { 'retry-after': String(limit.retryAfterSeconds) } },
    );
  }

  const body = whatIfSchema.safeParse(await request.json().catch(() => ({})));
  if (!body.success) {
    return NextResponse.json({ error: firstIssue(body.error) }, { status: 400 });
  }

  const analysis = await getAnalysis(id);
  if (!analysis || (analysis.userId && analysis.userId !== ownerKey(identity))) {
    return NextResponse.json({ error: 'Analysis not found.' }, { status: 404 });
  }

  try {
    const provider = await getDataProvider();
    const outcome = await simulateWhatIf(
      analysis.result,
      provider,
      body.data.skillIds,
      body.data.level,
    );
    return NextResponse.json(outcome);
  } catch (error) {
    if (error instanceof WhatIfError) {
      return NextResponse.json({ error: error.message }, { status: 422 });
    }
    console.error('[api/analysis/whatif]', error);
    return NextResponse.json({ error: 'Could not run the what-if.' }, { status: 500 });
  }
}
