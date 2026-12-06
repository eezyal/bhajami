import assert from 'node:assert/strict';

const BASE_URL = (process.argv[2] || process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3100').replace(/\/$/, '');

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function runPool<T>(
  total: number,
  concurrency: number,
  worker: (idx: number) => Promise<T>,
): Promise<T[]> {
  const results: T[] = new Array(total);
  let cursor = 0;
  const runners = Array.from({ length: concurrency }, async () => {
    while (cursor < total) {
      const idx = cursor++;
      results[idx] = await worker(idx);
    }
  });
  await Promise.all(runners);
  return results;
}

function makeTinyMp3Blob(): Blob {
  const buf = Buffer.concat([
    Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xfb, 0x90, 0x00]),
    Buffer.alloc(1024, 0xaa),
  ]);
  return new Blob([buf], { type: 'audio/mpeg' });
}

async function main(): Promise<void> {
  const readPaths = ['/', '/api/health', '/api/bhajans', '/api/bhajans/sundara-sundara-vinayaka'];
  console.log(`[burst] Running 500 concurrent read requests against ${BASE_URL}...`);
  const readResults = await runPool(500, 50, async (i) => {
    const p = readPaths[i % readPaths.length];
    const t0 = performance.now();
    const res = await fetch(`${BASE_URL}${p}`);
    await res.arrayBuffer();
    return { status: res.status, ms: performance.now() - t0 };
  });

  const read5xx = readResults.filter((r) => r.status >= 500).length;
  const readLatencies = readResults.map((r) => r.ms).sort((a, b) => a - b);
  console.log(
    `[burst] 500 reads: 5xx=${read5xx}, p50=${percentile(readLatencies, 50).toFixed(1)}ms, p95=${percentile(readLatencies, 95).toFixed(1)}ms`,
  );
  assert.equal(read5xx, 0, 'Expected 0 HTTP 5xx errors on read burst');

  console.log('[burst] Running 20 concurrent audio upload requests...');
  const uploadResults = await runPool(20, 10, async (i) => {
    const form = new FormData();
    form.set('file', makeTinyMp3Blob(), `burst-${i}.mp3`);
    const t0 = performance.now();
    const res = await fetch(`${BASE_URL}/api/uploaded-audio`, {
      method: 'POST',
      headers: {
        'x-bhajami-universal-sairam': '1',
        // Vary forwarded IP so burst tests server stability rather than 5/15m IP limiter
        'x-forwarded-for': `10.0.${Math.floor(i / 250)}.${(i % 250) + 1}`,
      },
      body: form,
    });
    await res.text();
    return { status: res.status, ms: performance.now() - t0 };
  });

  const upload5xx = uploadResults.filter((r) => r.status >= 500).length;
  const uploadLatencies = uploadResults.map((r) => r.ms).sort((a, b) => a - b);
  console.log(
    `[burst] 20 uploads: 5xx=${upload5xx}, p50=${percentile(uploadLatencies, 50).toFixed(1)}ms, p95=${percentile(uploadLatencies, 95).toFixed(1)}ms`,
  );
  assert.equal(upload5xx, 0, 'Expected 0 HTTP 5xx errors on upload burst');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
