#!/usr/bin/env node
/**
 * Generates palette-harmonized `bhaJamISai` header brand icons across all 12 themes.
 * Keeps the closest uploaded icons (`gold`, `terracotta`, `blue`, and sage-warmed `green`),
 * and generates 6 luminance-preserving 3-tone remapped variants (`sandalwood`,
 * `indigo-gold`, `crimson-brass`, `lavender`, `royal-saffron`, `sapphire-saffron`)
 * so every theme's dark medallion, mid/lighter bezel, and brightest contrasting glyph
 * belong directly to that theme's devotional palette.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(path.resolve(process.cwd(), 'apps/web/package.json'));
const sharp = require('sharp');

const SOURCE_SHEET =
  '/Users/chax/.gemini/antigravity/brain/431bc088-4b9f-470e-8c46-99c8fe15bfd5/.user_uploaded/media_1796352716802_85606cff.jpg';
const WEB_OUT_DIR = path.resolve(process.cwd(), 'apps/web/public/images/brand');
const MOB_OUT_DIR = path.resolve(process.cwd(), 'apps/mobile/assets/brand');
const PREVIEW_OUT =
  '/Users/chax/.gemini/antigravity/brain/431bc088-4b9f-470e-8c46-99c8fe15bfd5/scratch/theme-icons-12-preview.png';

const ICON_SIZE = 192;
const ROUNDED_MASK_SVG = Buffer.from(
  `<svg width="${ICON_SIZE}" height="${ICON_SIZE}" xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="${ICON_SIZE}" height="${ICON_SIZE}" rx="42" ry="42" fill="#ffffff"/></svg>`,
);

function smootherstep(x) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function srgbToLin(c) {
  const u = c / 255;
  return u <= 0.04045 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4);
}

function linToSrgb(u) {
  const c =
    u <= 0.0031308
      ? 12.92 * u
      : 1.055 * Math.pow(Math.max(0, Math.min(1, u)), 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(c * 255)));
}

function hexToLin(hex) {
  const clean = hex.replace('#', '');
  return [
    srgbToLin(parseInt(clean.slice(0, 2), 16)),
    srgbToLin(parseInt(clean.slice(2, 4), 16)),
    srgbToLin(parseInt(clean.slice(4, 6), 16)),
  ];
}

function mixLin(a, b, t) {
  const k = Math.max(0, Math.min(1, t));
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

function lumLinRgb(rgb) {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

async function extractEqualizedIcon(spec) {
  const { data, info } = await sharp(SOURCE_SHEET)
    .extract({ left: spec.left, top: spec.top, width: spec.width, height: spec.height })
    .resize(ICON_SIZE, ICON_SIZE, { kernel: 'lanczos3' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const W = info.width;
  const H = info.height;
  const cx = (W - 1) / 2;
  const cy = (H - 1) / 2;

  let upSum = 0;
  let upN = 0;
  let loSum = 0;
  let loN = 0;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const dist = Math.hypot(x - cx, y - cy);
      if (dist <= 0.36 * W || dist >= 0.49 * W) continue;
      const i = (y * W + x) * 4;
      const lum =
        0.2126 * srgbToLin(data[i]) +
        0.7152 * srgbToLin(data[i + 1]) +
        0.0722 * srgbToLin(data[i + 2]);
      if (y >= 10 && y <= 65) {
        upSum += lum;
        upN += 1;
      } else if (y >= 126 && y <= 182) {
        loSum += lum;
        loN += 1;
      }
    }
  }
  const upAvg = upSum / Math.max(1, upN);
  const loAvg = loSum / Math.max(1, loN);
  const targetGain = Math.max(1.0, (upAvg * 0.96) / Math.max(1e-5, loAvg));

  const out = Buffer.from(data);
  for (let y = 0; y < H; y += 1) {
    const tVert = smootherstep((y / (H - 1) - 0.22) / 0.78);
    for (let x = 0; x < W; x += 1) {
      const dist = Math.hypot(x - cx, y - cy);
      const medallionBlend = 0.8 + 0.2 * smootherstep((dist / W - 0.32) / 0.06);
      const gain = 1 + (targetGain - 1) * tVert * medallionBlend;
      const i = (y * W + x) * 4;
      for (let ch = 0; ch < 3; ch += 1) {
        let vLin = srgbToLin(data[i + ch]) * gain;
        if (vLin > 0.88) {
          vLin = 0.88 + 0.12 * (1 - Math.exp(-(vLin - 0.88) / 0.25));
        }
        out[i + ch] = linToSrgb(vLin);
      }
    }
  }
  return out;
}

/**
 * Remaps the base brightened emblem's 3D bezel, embossed medallion, and glowing `भं` glyph
 * strictly into a theme's 3-tone palette:
 *   - bezel (outer): dark/mid/highlight from `bezelHex`
 *   - medallion (inner dark): deep/mid from `medallionHex`
 *   - glyph (inner bright): `glyphHex` + luminous core
 */
function buildPaletteRemappedRaw(baseRaw, W, H, palette) {
  const cx = (W - 1) / 2;
  const cy = (H - 1) / 2;

  const bezelMid = hexToLin(palette.bezelHex);
  const bezelDark = mixLin(bezelMid, [0, 0, 0], palette.bezelShadeDark ?? 0.56);
  const bezelBright = mixLin(bezelMid, [1, 1, 1], palette.bezelHighlight ?? 0.32);

  const medBase = hexToLin(palette.medallionHex);
  const medDeep = mixLin(medBase, [0, 0, 0], 0.42);
  const medRingLight = mixLin(medBase, bezelBright, 0.45);

  const glyphBase = hexToLin(palette.glyphHex);
  const glyphCore = mixLin(glyphBase, [1, 1, 1], 0.6);

  // Measure base raw median luminance ranges in bezel & medallion for accurate tone mapping
  let minBez = 1;
  let maxBez = 0;
  let medBgLum = 0;
  let medBgN = 0;
  const lums = new Float32Array(W * H);

  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      const lum =
        0.2126 * srgbToLin(baseRaw[i]) +
        0.7152 * srgbToLin(baseRaw[i + 1]) +
        0.0722 * srgbToLin(baseRaw[i + 2]);
      lums[y * W + x] = lum;
      const dist = Math.hypot(x - cx, y - cy);
      if (dist > 0.375 * W && dist < 0.475 * W) {
        if (lum < minBez) minBez = lum;
        if (lum > maxBez) maxBez = lum;
      } else if (dist < 0.31 * W && lum < 0.16) {
        medBgLum += lum;
        medBgN += 1;
      }
    }
  }
  const medMidBase = Math.max(0.055, (medBgLum / Math.max(1, medBgN)) * 1.15);

  const out = Buffer.from(baseRaw);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const p = y * W + x;
      const i = p * 4;
      const lum = lums[p];
      const dist = Math.hypot(x - cx, y - cy);

      // 1. Outer Bezel color
      const tBez = Math.max(0, Math.min(1, (lum - minBez) / Math.max(0.02, maxBez - minBez)));
      let colBez;
      if (tBez < 0.52) {
        colBez = mixLin(bezelDark, bezelMid, tBez / 0.52);
      } else {
        colBez = mixLin(bezelMid, bezelBright, (tBez - 0.52) / 0.48);
      }

      // 2. Inner Medallion color (deep surface -> ring highlights -> bright glyph)
      let colMed;
      // Preserve fine mridangam / ring texture in dark/mid, glow glyph strongly above threshold
      const glowStart = medMidBase * 1.18;
      const glowFull = 0.56;
      if (lum <= glowStart) {
        const tDark = Math.max(0, Math.min(1, lum / Math.max(0.02, glowStart)));
        colMed = mixLin(medDeep, medBase, smootherstep(tDark));
      } else if (lum < glowFull) {
        const tGlow = smootherstep((lum - glowStart) / Math.max(0.02, glowFull - glowStart));
        // Subtle transition via embossed medallion ring highlight to luminous glyph
        const aura = mixLin(medRingLight, glyphBase, 0.72);
        colMed = mixLin(medBase, aura, tGlow);
      } else {
        const tCore = smootherstep((lum - glowFull) / Math.max(0.02, 0.96 - glowFull));
        colMed = mixLin(glyphBase, glyphCore, tCore);
      }

      // 3. Feather seamlessly across circular medallion border (dist 0.345..0.375 * W)
      const isOuter = smootherstep((dist / W - 0.345) / 0.03);
      const finalLin = mixLin(colMed, colBez, isOuter);

      out[i] = linToSrgb(finalLin[0]);
      out[i + 1] = linToSrgb(finalLin[1]);
      out[i + 2] = linToSrgb(finalLin[2]);
    }
  }
  return out;
}

/**
 * Keeps the original green bezel & dark moss medallion, while gently warming
 * the overly icy cyan glyph toward Olive & Faithful Green's calm sage-ivory `#E3F0E8`.
 */
function buildSageWarmedGreen(greenRaw, W, H) {
  const cx = (W - 1) / 2;
  const cy = (H - 1) / 2;
  const sageIvory = hexToLin('#E3F0E8');
  const sageGlow = hexToLin('#BFD8CA');
  const out = Buffer.from(greenRaw);

  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const dist = Math.hypot(x - cx, y - cy);
      if (dist > 0.365 * W) continue;
      const i = (y * W + x) * 4;
      const r = srgbToLin(greenRaw[i]);
      const g = srgbToLin(greenRaw[i + 1]);
      const b = srgbToLin(greenRaw[i + 2]);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const strength = smootherstep((lum - 0.08) / 0.38) * (1 - smootherstep((dist / W - 0.335) / 0.03));
      if (strength <= 0.005) continue;
      const targetHue = lum > 0.48 ? mixLin(sageGlow, sageIvory, (lum - 0.48) / 0.52) : sageGlow;
      const targetScale = lum / Math.max(1e-4, lumLinRgb(targetHue));
      const matched = [targetHue[0] * targetScale, targetHue[1] * targetScale, targetHue[2] * targetScale];
      const blended = mixLin([r, g, b], matched, strength * 0.85);
      out[i] = linToSrgb(blended[0]);
      out[i + 1] = linToSrgb(blended[1]);
      out[i + 2] = linToSrgb(blended[2]);
    }
  }
  return out;
}

async function encodeMaskedPng(rawBuf) {
  return sharp(rawBuf, { raw: { width: ICON_SIZE, height: ICON_SIZE, channels: 4 } })
    .composite([{ input: ROUNDED_MASK_SVG, blend: 'dest-in' }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

function escapeXml(s) {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

(async () => {
  fs.mkdirSync(WEB_OUT_DIR, { recursive: true });
  fs.mkdirSync(MOB_OUT_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(PREVIEW_OUT), { recursive: true });

  // Remove obsolete `icon-plum.png` replaced by crimson-brass & lavender
  for (const dir of [WEB_OUT_DIR, MOB_OUT_DIR]) {
    const oldPlum = path.join(dir, 'icon-plum.png');
    if (fs.existsSync(oldPlum)) fs.unlinkSync(oldPlum);
  }

  const baseSpecs = {
    blue: { left: 52, top: 205, width: 162, height: 162 },
    gold: { left: 431, top: 205, width: 162, height: 162 },
    green: { left: 620, top: 205, width: 162, height: 162 },
    terracotta: { left: 809, top: 205, width: 162, height: 162 },
  };

  const blueRaw = await extractEqualizedIcon(baseSpecs.blue);
  const goldRaw = await extractEqualizedIcon(baseSpecs.gold);
  const greenOrigRaw = await extractEqualizedIcon(baseSpecs.green);
  const terracottaRaw = await extractEqualizedIcon(baseSpecs.terracotta);
  const greenSageRaw = buildSageWarmedGreen(greenOrigRaw, ICON_SIZE, ICON_SIZE);

  // Neutral-luminance master base (`blueRaw` has the cleanest crisp highlights & detail)
  const variants = {
    gold: await encodeMaskedPng(goldRaw),
    terracotta: await encodeMaskedPng(terracottaRaw),
    green: await encodeMaskedPng(greenSageRaw),
    blue: await encodeMaskedPng(blueRaw),
    sandalwood: await encodeMaskedPng(
      buildPaletteRemappedRaw(goldRaw, ICON_SIZE, ICON_SIZE, {
        bezelHex: '#8C6A4A',
        medallionHex: '#523C28',
        glyphHex: '#F5EFE6',
        bezelShadeDark: 0.45,
        bezelHighlight: 0.28,
      }),
    ),
    'indigo-gold': await encodeMaskedPng(
      buildPaletteRemappedRaw(blueRaw, ICON_SIZE, ICON_SIZE, {
        bezelHex: '#2D3A60',
        medallionHex: '#151B2E',
        glyphHex: '#F3CD72',
        bezelShadeDark: 0.48,
        bezelHighlight: 0.22,
      }),
    ),
    'crimson-brass': await encodeMaskedPng(
      buildPaletteRemappedRaw(goldRaw, ICON_SIZE, ICON_SIZE, {
        bezelHex: '#8E2836',
        medallionHex: '#4E121C',
        glyphHex: '#F2D69B',
        bezelShadeDark: 0.46,
        bezelHighlight: 0.24,
      }),
    ),
    lavender: await encodeMaskedPng(
      buildPaletteRemappedRaw(blueRaw, ICON_SIZE, ICON_SIZE, {
        bezelHex: '#7B6EA1',
        medallionHex: '#3B3452',
        glyphHex: '#F0EAFC',
        bezelShadeDark: 0.42,
        bezelHighlight: 0.26,
      }),
    ),
    'royal-saffron': await encodeMaskedPng(
      buildPaletteRemappedRaw(blueRaw, ICON_SIZE, ICON_SIZE, {
        bezelHex: '#16589C',
        medallionHex: '#0A2547',
        glyphHex: '#FFCA84',
        bezelShadeDark: 0.45,
        bezelHighlight: 0.24,
      }),
    ),
    'sapphire-saffron': await encodeMaskedPng(
      buildPaletteRemappedRaw(blueRaw, ICON_SIZE, ICON_SIZE, {
        bezelHex: '#2963AD',
        medallionHex: '#0D213F',
        glyphHex: '#FFB66A',
        bezelShadeDark: 0.48,
        bezelHighlight: 0.25,
      }),
    ),
  };

  for (const [variant, buf] of Object.entries(variants)) {
    const fname = `icon-${variant}.png`;
    fs.writeFileSync(path.join(WEB_OUT_DIR, fname), buf);
    fs.writeFileSync(path.join(MOB_OUT_DIR, fname), buf);
    console.log('WROTE', fname, buf.length, 'bytes');
  }

  // Render realistic 12-theme header preview sheet (2 cols x 6 rows)
  const themeCards = [
    { name: 'Dawn & Sacred Warmth', surface: '#F3ECE0', border: '#DFCEB4', text: '#2E231C', swatches: ['#FBF8F1', '#F3ECE0', '#C4631D', '#C89B3C'], icon: 'gold' },
    { name: 'Stillness & Minimalism', surface: '#EFECE6', border: '#D6D1C7', text: '#262A29', swatches: ['#F8F9F7', '#EFECE6', '#8C6A4A', '#688071'], icon: 'sandalwood' },
    { name: 'Evening Sanctuary', surface: '#1C2236', border: '#343F5E', text: '#F2EDE4', swatches: ['#121624', '#1C2236', '#E5B85C', '#C97A40'], icon: 'indigo-gold' },
    { name: 'Heritage & Reverence', surface: '#F2E8DF', border: '#DBC7B8', text: '#291B1B', swatches: ['#FAF6F0', '#F2E8DF', '#7A1F2B', '#B88A44'], icon: 'crimson-brass' },
    { name: 'Olive & Faithful Green', surface: '#E6EAE2', border: '#C8D1C2', text: '#2A312D', swatches: ['#F5F7F2', '#E6EAE2', '#5D7D6D', '#6E857A'], icon: 'green' },
    { name: 'Terracotta & Hope', surface: '#EEE2D4', border: '#D9C2AC', text: '#4F3A31', swatches: ['#FAF3EB', '#EEE2D4', '#D17A5B', '#BC6A4A'], icon: 'terracotta' },
    { name: 'Harmony & Blue Sky', surface: '#DDE6ED', border: '#BCCAD8', text: '#2C3A4A', swatches: ['#EDF2F7', '#DDE6ED', '#6D9DC5', '#5D8CAF'], icon: 'blue' },
    { name: 'Aethereal & Lavender', surface: '#3C394D', border: '#57516E', text: '#E6E0F5', swatches: ['#2A2735', '#3C394D', '#A49BC2', '#8877A8'], icon: 'lavender' },
    { name: 'Prashanthi Home · Dawn', surface: '#F2ECE1', border: '#E1DDD8', text: '#2A211B', swatches: ['#FAF7F2', '#F2ECE1', '#C4631D', '#C89B3C'], icon: 'gold' },
    { name: 'Prashanthi Home · Dusk', surface: '#1A2032', border: '#343948', text: '#F3EFE6', swatches: ['#111521', '#1A2032', '#E5B85C', '#C97A40'], icon: 'indigo-gold' },
    { name: 'Human Values · Dawn', surface: '#EEF3F8', border: '#CFDCE9', text: '#0B2545', swatches: ['#F9FAFC', '#EEF3F8', '#0D4C8B', '#DF6B1B'], icon: 'royal-saffron' },
    { name: 'Human Values · Dusk', surface: '#112645', border: '#283D5B', text: '#F7F9FC', swatches: ['#0A192F', '#112645', '#4A90E2', '#F0822E'], icon: 'sapphire-saffron' },
  ];

  const colW = 580;
  const rowH = 128;
  const sheetW = colW * 2;
  const sheetH = rowH * 6;
  const svgParts = [`<svg width="${sheetW}" height="${sheetH}" xmlns="http://www.w3.org/2000/svg">`];
  const composites = [];

  for (let idx = 0; idx < themeCards.length; idx += 1) {
    const card = themeCards[idx];
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x0 = col * colW;
    const y0 = row * rowH;

    svgParts.push(
      `<rect x="${x0}" y="${y0}" width="${colW}" height="${rowH}" fill="${card.surface}" stroke="${card.border}" stroke-width="2"/>`,
      `<text x="${x0 + 186}" y="${y0 + 48}" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="22" font-weight="700" fill="${card.text}">bhaJamISai</text>`,
      `<text x="${x0 + 186}" y="${y0 + 76}" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="16" font-weight="600" fill="${card.text}" opacity="0.82">${escapeXml(card.name)}</text>`,
      `<text x="${x0 + 186}" y="${y0 + 100}" font-family="ui-monospace, SFMono-Regular, monospace" font-size="13" fill="${card.text}" opacity="0.65">icon-${card.icon}.png</text>`,
    );
    card.swatches.forEach((sw, si) => {
      svgParts.push(
        `<circle cx="${x0 + colW - 96 + si * 22}" cy="${y0 + 42}" r="8" fill="${sw}" stroke="${card.border}" stroke-width="1.5"/>`,
      );
    });

    const bigIcon = await sharp(variants[card.icon]).resize(88, 88, { kernel: 'lanczos3' }).toBuffer();
    const smIcon = await sharp(variants[card.icon]).resize(42, 42, { kernel: 'lanczos3' }).toBuffer();
    composites.push({ input: bigIcon, left: x0 + 22, top: y0 + 20 });
    composites.push({ input: smIcon, left: x0 + 126, top: y0 + 43 });
  }
  svgParts.push('</svg>');

  await sharp(Buffer.from(svgParts.join('')))
    .composite(composites)
    .png()
    .toFile(PREVIEW_OUT);
  console.log('WROTE preview sheet:', PREVIEW_OUT);
})();
