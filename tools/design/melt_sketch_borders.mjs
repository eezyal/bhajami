#!/usr/bin/env node
/**
 * Batch-melts rectangular box borders & picture frames from uploaded custom sketches,
 * regenerates Dark-mode Chiaroscuro masks, and optionally syncs updated PNGs and
 * cache-busted manifest revisions (`&v=<rev>`) to Firebase Cloud Storage.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(
  path.resolve(process.cwd(), 'apps/web/package.json'),
);
const sharp = require('sharp');

function parseArgs(argv) {
  const args = {
    inputDir: path.resolve(process.cwd(), 'apps/web/public/images/sketch'),
    outputDir: path.resolve(process.cwd(), 'apps/web/public/images/sketch'),
    manifestPath: path.resolve(process.cwd(), 'apps/web/data/custom-sketches.json'),
    syncCloud: false,
    vignette: 0.72,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--input-dir' && argv[i + 1]) {
      args.inputDir = path.resolve(argv[++i]);
    } else if (a === '--output-dir' && argv[i + 1]) {
      args.outputDir = path.resolve(argv[++i]);
    } else if (a === '--manifest' && argv[i + 1]) {
      args.manifestPath = path.resolve(argv[++i]);
    } else if (a === '--sync-cloud') {
      args.syncCloud = true;
    } else if (a === '--vignette' && argv[i + 1]) {
      args.vignette = Number(argv[++i]) || 0.72;
    }
  }
  return args;
}

function loadEnvQuietly(envPath) {
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function smootherstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function hashSeed(input) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 10000;
}

function organicHarmonic(u, v, seed) {
  const p1 = (seed % 97) * 0.064;
  const p2 = ((seed * 7) % 101) * 0.062;
  const p3 = ((seed * 13) % 89) * 0.071;
  const w1 = Math.sin(u * 5.2 + v * 3.7 + p1);
  const w2 = Math.cos(u * 8.9 - v * 6.3 + p2);
  const w3 = Math.sin((u + v) * 11.4 + p3);
  return (w1 * 0.5 + w2 * 0.32 + w3 * 0.18) * 0.032;
}

function buildOrganicBorderMeltMask(size, rect, vignetteStrength, seed) {
  const total = size * size;
  const mask = new Float64Array(total);
  const rx0 = Math.max(0, Math.min(size - 1, Math.round(rect.x)));
  const ry0 = Math.max(0, Math.min(size - 1, Math.round(rect.y)));
  const rx1 = Math.max(rx0 + 1, Math.min(size, Math.round(rect.x + rect.width)));
  const ry1 = Math.max(ry0 + 1, Math.min(size, Math.round(rect.y + rect.height)));
  const rw = rx1 - rx0;
  const rh = ry1 - ry0;
  const denomX = Math.max(1, rw - 1);
  const denomY = Math.max(1, rh - 1);

  const vs = Math.max(0, Math.min(1, vignetteStrength));
  const fx = 0.10 + 0.12 * vs;
  const ft = 0.08 + 0.09 * vs;
  const fb = 0.11 + 0.12 * vs;

  for (let y = ry0; y < ry1; y += 1) {
    const v = (y - ry0) / denomY;
    const vWaveLeft = organicHarmonic(0.05, v, seed + 11);
    const vWaveRight = organicHarmonic(0.95, v, seed + 23);

    for (let x = rx0; x < rx1; x += 1) {
      const u = (x - rx0) / denomX;
      const n = organicHarmonic(u, v, seed);
      const uWaveTop = organicHarmonic(u, 0.05, seed + 37);
      const uWaveBot = organicHarmonic(u, 0.95, seed + 53);

      const fadeLeft = smootherstep(0, Math.max(0.03, fx + vWaveLeft), u);
      const fadeRight = smootherstep(0, Math.max(0.03, fx + vWaveRight), 1 - u);
      const fadeTop = smootherstep(0, Math.max(0.03, ft + uWaveTop), v);
      const fadeBottom = smootherstep(0, Math.max(0.03, fb + uWaveBot), 1 - v);
      const rectFade = fadeLeft * fadeRight * fadeTop * fadeBottom;

      const ax = Math.abs((u - 0.5) / 0.49);
      const ay = Math.abs((v - 0.47) / 0.51);
      const d = Math.pow(Math.pow(ax, 2.4) + Math.pow(ay, 2.4), 1 / 2.4) + 0.042 * (n / 0.032);
      const inner = 0.74 - 0.14 * vs;
      const outer = 1.00 - 0.03 * vs;
      const ovalFade = 1 - smootherstep(inner, outer, d);
      const cornerFactor = vs >= 0.2 ? ovalFade : 1 - (vs / 0.2) * (1 - ovalFade);

      mask[y * size + x] = rectFade * cornerFactor;
    }
  }
  return mask;
}

function separableBoxBlurPass(input, size, radius) {
  if (radius <= 0) return new Float64Array(input);
  const horiz = new Float64Array(size * size);
  const acc = new Float64Array(size + 1);

  for (let y = 0; y < size; y += 1) {
    const row = y * size;
    acc[0] = 0;
    for (let x = 0; x < size; x += 1) acc[x + 1] = acc[x] + input[row + x];
    for (let x = 0; x < size; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(size - 1, x + radius);
      horiz[row + x] = (acc[x1 + 1] - acc[x0]) / (x1 - x0 + 1);
    }
  }

  const out = new Float64Array(size * size);
  for (let x = 0; x < size; x += 1) {
    acc[0] = 0;
    for (let y = 0; y < size; y += 1) acc[y + 1] = acc[y] + horiz[y * size + x];
    for (let y = 0; y < size; y += 1) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(size - 1, y + radius);
      out[y * size + x] = (acc[y1 + 1] - acc[y0]) / (y1 - y0 + 1);
    }
  }
  return out;
}

function gaussianApproxBlur(input, size, radius) {
  let buf = separableBoxBlurPass(input, size, radius);
  buf = separableBoxBlurPass(buf, size, radius);
  return separableBoxBlurPass(buf, size, radius);
}

function dilateBinary(mask, size, radius) {
  const horiz = new Uint8Array(size * size);
  const rowAcc = new Int32Array(size + 1);
  for (let y = 0; y < size; y += 1) {
    const row = y * size;
    rowAcc[0] = 0;
    for (let x = 0; x < size; x += 1) rowAcc[x + 1] = rowAcc[x] + (mask[row + x] ? 1 : 0);
    for (let x = 0; x < size; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(size - 1, x + radius);
      horiz[row + x] = rowAcc[x1 + 1] - rowAcc[x0] > 0 ? 1 : 0;
    }
  }
  const out = new Uint8Array(size * size);
  const colAcc = new Int32Array(size + 1);
  for (let x = 0; x < size; x += 1) {
    colAcc[0] = 0;
    for (let y = 0; y < size; y += 1) colAcc[y + 1] = colAcc[y] + (horiz[y * size + x] ? 1 : 0);
    for (let y = 0; y < size; y += 1) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(size - 1, y + radius);
      out[y * size + x] = colAcc[y1 + 1] - colAcc[y0] > 0 ? 1 : 0;
    }
  }
  return out;
}

function erodeBinary(mask, size, radius) {
  const total = size * size;
  const inv = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) inv[i] = mask[i] ? 0 : 1;
  const dilInv = dilateBinary(inv, size, radius);
  const out = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) out[i] = dilInv[i] ? 0 : 1;
  return out;
}

function floodFillInterior(mask, size) {
  const total = size * size;
  const exterior = new Uint8Array(total);
  const queue = new Int32Array(total);
  let tail = 0;
  const enqueueIfBg = (idx) => {
    if (!mask[idx] && !exterior[idx]) {
      exterior[idx] = 1;
      queue[tail++] = idx;
    }
  };
  for (let x = 0; x < size; x += 1) {
    enqueueIfBg(x);
    enqueueIfBg((size - 1) * size + x);
  }
  for (let y = 0; y < size; y += 1) {
    enqueueIfBg(y * size);
    enqueueIfBg(y * size + (size - 1));
  }
  let head = 0;
  while (head < tail) {
    const idx = queue[head++];
    const y = (idx / size) | 0;
    const x = idx % size;
    if (x > 0) enqueueIfBg(idx - 1);
    if (x + 1 < size) enqueueIfBg(idx + 1);
    if (y > 0) enqueueIfBg(idx - size);
    if (y + 1 < size) enqueueIfBg(idx + size);
  }
  const out = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) out[i] = exterior[i] ? 0 : 1;
  return out;
}

function morphologicalClosedInteriorMask(inkMap, size, threshold, dilateRadius, erodeRadius) {
  const total = size * size;
  const binary = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) binary[i] = inkMap[i] > threshold ? 1 : 0;
  const dilated = dilateBinary(binary, size, dilateRadius);
  const filled = floodFillInterior(dilated, size);
  const eroded = erodeBinary(filled, size, erodeRadius);
  const out = new Float64Array(total);
  for (let i = 0; i < total; i += 1) out[i] = eroded[i] ? 1 : 0;
  return out;
}

function detectTightBoundingBox(inkMap, size) {
  const rowActive = new Int32Array(size);
  const colActive = new Int32Array(size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (inkMap[y * size + x] > 0.04) {
        rowActive[y] += 1;
        colActive[x] += 1;
      }
    }
  }
  let xMin = 0;
  while (xMin < size - 1 && colActive[xMin] < 8) xMin += 1;
  let xMax = size - 1;
  while (xMax > xMin && colActive[xMax] < 8) xMax -= 1;
  let yMin = 0;
  while (yMin < size - 1 && rowActive[yMin] < 8) yMin += 1;
  let yMax = size - 1;
  while (yMax > yMin && rowActive[yMax] < 8) yMax -= 1;

  if (xMax - xMin < 32 || yMax - yMin < 32) {
    return { xMin: 0, yMin: 0, xMax: size - 1, yMax: size - 1 };
  }
  return { xMin, yMin, xMax, yMax };
}

function computeSideInset(inkMap, size, bbox, side) {
  const bw = bbox.xMax - bbox.xMin + 1;
  const bh = bbox.yMax - bbox.yMin + 1;
  const isHorizEdge = side === 'top' || side === 'bottom';
  const dim = isHorizEdge ? bh : bw;
  const maxFrac = side === 'top' ? 0.11 : 0.125;
  const maxScan = Math.max(12, Math.round(dim * 0.12));
  const maxInset = Math.max(12, Math.floor(dim * maxFrac));

  const px0 = bbox.xMin + Math.floor(bw * 0.2);
  const px1 = Math.max(px0 + 1, bbox.xMax - Math.floor(bw * 0.2));
  const py0 = bbox.yMin + Math.floor(bh * 0.2);
  const py1 = Math.max(py0 + 1, bbox.yMax - Math.floor(bh * 0.2));

  let hasOuterEdgeArtifact = false;
  let lastHighLine = -1;

  for (let k = 0; k <= maxScan; k += 1) {
    let countInk = 0;
    let sumInk = 0;
    let spanLen = 0;

    if (side === 'left' || side === 'right') {
      const x = side === 'left' ? bbox.xMin + k : bbox.xMax - k;
      if (x < 0 || x >= size) break;
      spanLen = py1 - py0 + 1;
      for (let y = py0; y <= py1; y += 1) {
        const val = inkMap[y * size + x];
        sumInk += val;
        if (val > 0.10) countInk += 1;
      }
    } else {
      const y = side === 'top' ? bbox.yMin + k : bbox.yMax - k;
      if (y < 0 || y >= size) break;
      spanLen = px1 - px0 + 1;
      for (let x = px0; x <= px1; x += 1) {
        const val = inkMap[y * size + x];
        sumInk += val;
        if (val > 0.10) countInk += 1;
      }
    }

    const continuity = countInk / Math.max(1, spanLen);
    const meanAlpha = sumInk / Math.max(1, spanLen);
    if (k <= 8 && (continuity >= 0.25 || meanAlpha >= 0.08)) {
      hasOuterEdgeArtifact = true;
    }
    if (continuity >= 0.48) {
      lastHighLine = k;
    }
  }

  let inset = 0;
  if (hasOuterEdgeArtifact) inset = Math.max(inset, 12);
  if (lastHighLine >= 0) inset = Math.max(inset, lastHighLine + 4);
  return Math.min(maxInset, inset);
}

async function alphaToMaskPngBuffer(alpha, size) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i += 1) {
    rgba[i * 4 + 3] = alpha[i];
  }
  return sharp(rgba, { raw: { width: size, height: size, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

function measurePerimeterEdge(alpha, size, bbox) {
  const bw = Math.max(1, bbox.xMax - bbox.xMin + 1);
  const bh = Math.max(1, bbox.yMax - bbox.yMin + 1);
  const rowSum = new Float64Array(size);
  const colSum = new Float64Array(size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const a = alpha[y * size + x] / 255;
      rowSum[y] += a;
      colSum[x] += a;
    }
  }
  const band = 10;
  let l = 0, r = 0, t = 0, b = 0;
  for (let i = 0; i < band; i += 1) {
    l += colSum[Math.min(size - 1, bbox.xMin + i)] / bh;
    r += colSum[Math.max(0, bbox.xMax - i)] / bh;
    t += rowSum[Math.min(size - 1, bbox.yMin + i)] / bw;
    b += rowSum[Math.max(0, bbox.yMax - i)] / bw;
  }
  return Math.max(l / band, r / band, t / band, b / band);
}

async function processSketch(id, opts) {
  const lightName = `mask-${id}.png`;
  const darkName = `mask-dark-${id}.png`;
  const inPath = path.join(opts.inputDir, lightName);
  const { data, info } = await sharp(inPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const size = info.width;
  if (info.height !== size) {
    throw new Error(`Expected square sketch for ${id}, got ${info.width}x${info.height}`);
  }
  const total = size * size;
  const inkMap = new Float64Array(total);
  for (let i = 0; i < total; i += 1) {
    inkMap[i] = data[i * 4 + 3] / 255;
  }

  const bbox = detectTightBoundingBox(inkMap, size);
  const insetL = computeSideInset(inkMap, size, bbox, 'left');
  const insetR = computeSideInset(inkMap, size, bbox, 'right');
  const insetT = computeSideInset(inkMap, size, bbox, 'top');
  const insetB = computeSideInset(inkMap, size, bbox, 'bottom');

  const insetRect = {
    x: bbox.xMin + insetL,
    y: bbox.yMin + insetT,
    width: Math.max(32, bbox.xMax - bbox.xMin + 1 - insetL - insetR),
    height: Math.max(32, bbox.yMax - bbox.yMin + 1 - insetT - insetB),
  };

  const melt = buildOrganicBorderMeltMask(size, insetRect, opts.vignette, hashSeed(id));
  const meltedInk = new Float64Array(total);
  const lightAlpha = new Uint8Array(total);

  for (let i = 0; i < total; i += 1) {
    const ink = inkMap[i];
    const m = melt[i];
    const dustWeight = Math.max(0, Math.min(1, (0.18 - ink) / 0.18));
    const effectiveMelt = m * (1 - dustWeight * 0.35 * (1 - m));
    const val = Math.max(0, Math.min(1, ink * effectiveMelt));
    meltedInk[i] = val;
    lightAlpha[i] = Math.max(0, Math.min(255, Math.round(val * 255)));
  }

  const fgClosed = morphologicalClosedInteriorMask(meltedInk, size, 0.08, 10, 8);
  const core = gaussianApproxBlur(fgClosed, size, 9);
  const halo = gaussianApproxBlur(fgClosed, size, 36);
  const darkAlpha = new Uint8Array(total);

  for (let i = 0; i < total; i += 1) {
    const aura = Math.min(1, Math.max(core[i], halo[i] * 0.58));
    const glowMelt = melt[i] > 0 ? Math.pow(melt[i], 1.1) : 0;
    const darkVal = Math.max(0, Math.min(1, aura - meltedInk[i] * 0.94)) * glowMelt;
    darkAlpha[i] = Math.max(0, Math.min(255, Math.round(darkVal * 255)));
  }

  const [lightBuf, darkBuf] = await Promise.all([
    alphaToMaskPngBuffer(lightAlpha, size),
    alphaToMaskPngBuffer(darkAlpha, size),
  ]);

  await fsp.mkdir(opts.outputDir, { recursive: true });
  await Promise.all([
    fsp.writeFile(path.join(opts.outputDir, lightName), lightBuf),
    fsp.writeFile(path.join(opts.outputDir, darkName), darkBuf),
  ]);

  const postBbox = detectTightBoundingBox(meltedInk, size);
  const beforeEdge = measurePerimeterEdge(
    Uint8Array.from(inkMap, (v) => Math.round(v * 255)),
    size,
    bbox,
  );
  const afterEdge = measurePerimeterEdge(lightAlpha, size, postBbox);

  return {
    id,
    lightName,
    darkName,
    lightBuf,
    darkBuf,
    insets: [insetL, insetR, insetT, insetB],
    beforeEdge: +beforeEdge.toFixed(3),
    afterEdge: +afterEdge.toFixed(3),
  };
}

async function syncToCloud(results, manifest, manifestPath) {
  loadEnvQuietly(path.resolve(process.cwd(), 'apps/web/.env.local'));
  const adminApp = require('firebase-admin/app');
  const adminStorage = require('firebase-admin/storage');

  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'saibhajanverse';
  const bucketName =
    process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`;

  let app = adminApp.getApps().find((a) => a.name === '[DEFAULT]');
  if (!app) {
    const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
    if (credPath && fs.existsSync(credPath)) {
      const raw = JSON.parse(fs.readFileSync(credPath, 'utf8'));
      app = adminApp.initializeApp({
        credential: adminApp.cert(raw),
        projectId: raw.project_id || projectId,
      });
    } else if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
      const raw = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
      app = adminApp.initializeApp({
        credential: adminApp.cert(raw),
        projectId: raw.project_id || projectId,
      });
    } else {
      throw new Error('Firebase Admin credentials unavailable for --sync-cloud.');
    }
  }

  const bucket = adminStorage.getStorage(app).bucket(bucketName);
  const CONCURRENCY = 6;
  for (let i = 0; i < results.length; i += CONCURRENCY) {
    const batch = results.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.flatMap((res) => [
        bucket.file(`sketches/${res.lightName}`).save(res.lightBuf, {
          resumable: false,
          contentType: 'image/png',
          metadata: { cacheControl: 'public, max-age=31536000, immutable' },
        }),
        bucket.file(`sketches/${res.darkName}`).save(res.darkBuf, {
          resumable: false,
          contentType: 'image/png',
          metadata: { cacheControl: 'public, max-age=31536000, immutable' },
        }),
      ]),
    );
    console.log(`Uploaded ${Math.min(i + CONCURRENCY, results.length)}/${results.length} pairs to Cloud Storage.`);
  }

  let cloudItems = manifest.items;
  try {
    const cloudManifestFile = bucket.file('sketches/manifest.json');
    const [exists] = await cloudManifestFile.exists();
    if (exists) {
      const [buf] = await cloudManifestFile.download();
      const parsed = JSON.parse(buf.toString('utf8'));
      if (Array.isArray(parsed.items)) {
        const byId = new Map(manifest.items.map((x) => [x.id, x]));
        for (const item of parsed.items) {
          if (item?.id && !byId.has(item.id)) {
            const nextRev = typeof item.rev === 'number' && item.rev >= 2 ? item.rev : 2;
            byId.set(item.id, {
              ...item,
              rev: nextRev,
              lightUrl: `/api/sketches/asset?id=${encodeURIComponent(item.id)}&variant=light&v=${nextRev}`,
              darkUrl: `/api/sketches/asset?id=${encodeURIComponent(item.id)}&variant=dark&v=${nextRev}`,
            });
          }
        }
        cloudItems = Array.from(byId.values()).sort((a, b) =>
          (b.createdAt || '').localeCompare(a.createdAt || ''),
        );
      }
    }
  } catch {
    // Fallback cleanly to local manifest items
  }

  const nextPayload = {
    version: 1,
    updatedAt: new Date().toISOString(),
    items: cloudItems,
  };
  await bucket.file('sketches/manifest.json').save(JSON.stringify(nextPayload, null, 2), {
    resumable: false,
    contentType: 'application/json',
    metadata: { cacheControl: 'no-store' },
  });
  await fsp.writeFile(manifestPath, `${JSON.stringify(nextPayload, null, 2)}\n`, 'utf8');
  console.log(`Updated manifest (items=${cloudItems.length}) locally and in Cloud Storage.`);
}

async function main() {
  const opts = parseArgs(process.argv);
  const manifestRaw = await fsp.readFile(opts.manifestPath, 'utf8');
  const manifest = JSON.parse(manifestRaw);
  const items = Array.isArray(manifest.items) ? manifest.items : [];
  console.log(`Melting borders on ${items.length} custom sketches from ${opts.inputDir}...`);

  const results = [];
  for (const item of items) {
    const res = await processSketch(item.id, opts);
    results.push(res);
  }

  const maxAfter = Math.max(...results.map((r) => r.afterEdge));
  const avgAfter = results.reduce((s, r) => s + r.afterEdge, 0) / Math.max(1, results.length);
  console.log(
    `Processed ${results.length} sketches. Perimeter edge max=${maxAfter.toFixed(3)}, avg=${avgAfter.toFixed(3)}.`,
  );
  const topRemaining = [...results].sort((a, b) => b.afterEdge - a.afterEdge).slice(0, 6);
  for (const r of topRemaining) {
    console.log(
      `  ${r.id}: beforeEdge=${r.beforeEdge} -> afterEdge=${r.afterEdge} insets=[${r.insets.join(',')}]`,
    );
  }

  const updatedItems = items.map((item) => {
    const nextRev = typeof item.rev === 'number' && Number.isInteger(item.rev) ? item.rev + 1 : 2;
    return {
      ...item,
      rev: nextRev,
      lightUrl: `/api/sketches/asset?id=${encodeURIComponent(item.id)}&variant=light&v=${nextRev}`,
      darkUrl: `/api/sketches/asset?id=${encodeURIComponent(item.id)}&variant=dark&v=${nextRev}`,
    };
  });
  const updatedManifest = {
    version: 1,
    updatedAt: new Date().toISOString(),
    items: updatedItems,
  };

  if (opts.syncCloud) {
    await syncToCloud(results, updatedManifest, opts.manifestPath);
  } else {
    await fsp.writeFile(opts.manifestPath, `${JSON.stringify(updatedManifest, null, 2)}\n`, 'utf8');
    console.log('Dry-local mode complete (pass --sync-cloud to upload to Firebase Cloud Storage).');
  }
}

main().catch((err) => {
  console.error('melt_sketch_borders failed:', err?.message || err);
  process.exit(1);
});
