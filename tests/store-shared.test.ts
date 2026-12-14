import { createServer, type Server } from 'node:http';
import { rm } from 'node:fs/promises';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AnalysisResult } from '@/lib/analysis/analyze';
import { dataDir, getAnalysis, saveAnalysis } from '@/lib/analysis/store';

/** A tiny stand-in for the Redis REST endpoint: POST [command, ...args] -> { result }. */
const memory = new Map<string, string>();
let server: Server;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const [command, key, value] = JSON.parse(body) as string[];
      let result: string | null = null;
      if (req.headers.authorization !== 'Bearer test-token') {
        res.writeHead(401).end('{}');
        return;
      }
      if (command === 'SET') {
        memory.set(key as string, value as string);
        result = 'OK';
      }
      if (command === 'GET') result = memory.get(key as string) ?? null;
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ result }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as { port: number };
  process.env['KV_REST_API_URL'] = `http://127.0.0.1:${port}`;
  process.env['KV_REST_API_TOKEN'] = 'test-token';
});

afterAll(async () => {
  delete process.env['KV_REST_API_URL'];
  delete process.env['KV_REST_API_TOKEN'];
  await new Promise((resolve) => server.close(resolve));
});

describe('shared analysis store', () => {
  it('lets another instance (no local file) read what this one saved', async () => {
    const result = { score: { overall: 61.2 }, dataNotes: { isSample: true } } as unknown as AnalysisResult;
    const saved = await saveAnalysis({ userId: 'anon_x', cvId: null, result, isSample: true });
    expect(memory.size).toBe(1);

    // Simulate a different serverless instance: its disk does not have the file.
    await rm(path.join(dataDir(), 'analyses', `${saved.id}.json`), { force: true });

    const found = await getAnalysis(saved.id);
    expect(found?.id).toBe(saved.id);
    expect(found?.userId).toBe('anon_x');
    expect(found?.score).toBe(61.2);
  });

  it('returns null for an id nobody saved', async () => {
    expect(await getAnalysis('11111111-1111-4111-8111-111111111111')).toBeNull();
  });
});
