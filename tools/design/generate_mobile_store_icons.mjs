#!/usr/bin/env node
/**
 * Generates store-ready 1024x1024 icons and splash artwork in `apps/mobile/assets/store/`
 * from `apps/mobile/assets/brand/icon-gold.png`:
 *   - icon.png: 1024x1024 full-bleed RGB PNG (NO alpha channel) for iOS App Store & default icon
 *   - adaptive-icon-foreground.png: 1024x1024 RGBA circular medallion in Android 66% safe zone
 *   - adaptive-icon-monochrome.png: 1024x1024 RGBA monochrome white medallion ring + glyph
 *   - splash-icon.png: 1024x1024 RGBA centered medallion on transparent bg for #12101a splash
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(path.resolve(process.cwd(), 'apps/web/package.json'));
const sharp = require('sharp');

const SOURCE_ICON = path.resolve(process.cwd(), 'apps/mobile/assets/brand/icon-gold.png');
const OUT_DIR = path.resolve(process.cwd(), 'apps/mobile/assets/store');
const SIZE = 1024;

function smootherstep(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
}

async function generateFullBleedIosIcon() {
  // Upscale master gold icon to 1024x1024 and extend the warm gold bezel gradient seamlessly to full square corners
  const { data: srcRaw } = await sharp(SOURCE_ICON)
    .resize(SIZE, SIZE, { kernel: 'lanczos3' })
    .sharpen({ sigma: 0.9, m1: 0.6, m2: 1.4 })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  // Build crisp full-bleed warm gold bezel background matching icon-gold.png's top-to-bottom gradient
  const bgSvg = Buffer.from(`
    <svg width="${SIZE}" height="${SIZE}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="goldBezel" x1="0" y1="0" x2="0.15" y2="1">
          <stop offset="0%" stop-color="#E8BE72"/>
          <stop offset="48%" stop-color="#D79948"/>
          <stop offset="100%" stop-color="#E77E22"/>
        </linearGradient>
        <radialGradient id="bezelVignette" cx="50%" cy="46%" r="68%">
          <stop offset="55%" stop-color="#000000" stop-opacity="0"/>
          <stop offset="100%" stop-color="#4A240B" stop-opacity="0.22"/>
        </radialGradient>
      </defs>
      <rect width="${SIZE}" height="${SIZE}" fill="url(#goldBezel)"/>
      <rect width="${SIZE}" height="${SIZE}" fill="url(#bezelVignette)"/>
    </svg>
  `);
  const { data: bgRaw } = await sharp(bgSvg).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

  const out = Buffer.alloc(SIZE * SIZE * 3);
  const cx = (SIZE - 1) / 2;
  const cy = (SIZE - 1) / 2;

  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const idx4 = (y * SIZE + x) * 4;
      const idx3 = (y * SIZE + x) * 3;
      const dist = Math.hypot(x - cx, y - cy) / SIZE;
      // Preserve the circular medallion + outer rim fully, feather smoothly before the old rounded-square boundary (~0.45)
      const radialFade = 1 - smootherstep((dist - 0.385) / 0.065);
      const srcAlpha = (srcRaw[idx4 + 3] / 255) * radialFade;
      const inv = 1 - srcAlpha;

      out[idx3] = Math.round(srcRaw[idx4] * srcAlpha + bgRaw[idx4] * inv);
      out[idx3 + 1] = Math.round(srcRaw[idx4 + 1] * srcAlpha + bgRaw[idx4 + 1] * inv);
      out[idx3 + 2] = Math.round(srcRaw[idx4 + 2] * srcAlpha + bgRaw[idx4 + 2] * inv);
    }
  }

  return sharp(out, { raw: { width: SIZE, height: SIZE, channels: 3 } })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function generateCircularMedallionRgba(diameterPx) {
  // Crop the inner medallion cleanly from icon-gold.png inside its circular border and add crisp vector gold bezel ring
  const upscaled = await sharp(SOURCE_ICON)
    .resize(SIZE, SIZE, { kernel: 'lanczos3' })
    .sharpen({ sigma: 0.9, m1: 0.6, m2: 1.4 })
    .ensureAlpha()
    .raw()
    .toBuffer();

  const cx = (SIZE - 1) / 2;
  const cy = (SIZE - 1) / 2;
  const outerR = SIZE * 0.395;
  const feather = SIZE * 0.008;

  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const idx = (y * SIZE + x) * 4;
      const dist = Math.hypot(x - cx, y - cy);
      const keep = 1 - smootherstep((dist - (outerR - feather)) / (feather * 2));
      upscaled[idx + 3] = Math.round(upscaled[idx + 3] * keep);
    }
  }

  const croppedMedallion = await sharp(upscaled, {
    raw: { width: SIZE, height: SIZE, channels: 4 },
  })
    .extract({
      left: Math.round(cx - outerR),
      top: Math.round(cy - outerR),
      width: Math.round(outerR * 2),
      height: Math.round(outerR * 2),
    })
    .resize(diameterPx - 24, diameterPx - 24, { kernel: 'lanczos3' })
    .png()
    .toBuffer();

  const rimSvg = Buffer.from(`
    <svg width="${SIZE}" height="${SIZE}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="rimGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#F6D58E"/>
          <stop offset="50%" stop-color="#D5923C"/>
          <stop offset="100%" stop-color="#9A531C"/>
        </linearGradient>
      </defs>
      <circle cx="${SIZE / 2}" cy="${SIZE / 2}" r="${diameterPx / 2}" fill="url(#rimGrad)"/>
    </svg>
  `);

  const offset = Math.round((SIZE - (diameterPx - 24)) / 2);
  return sharp(rimSvg)
    .composite([{ input: croppedMedallion, left: offset, top: offset }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function generateMonochromeAdaptiveIcon(diameterPx) {
  // Extract luminous glyph + inner ring silhouette from icon-gold.png in pure white (#FFFFFF) inside 66% safe zone
  const { data: srcRaw } = await sharp(SOURCE_ICON)
    .resize(SIZE, SIZE, { kernel: 'lanczos3' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const glyphSize = Math.round(diameterPx * 0.92);
  const cx = (SIZE - 1) / 2;
  const cy = (SIZE - 1) / 2;
  const glyphBuf = Buffer.alloc(SIZE * SIZE * 4);

  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const idx = (y * SIZE + x) * 4;
      const dist = Math.hypot(x - cx, y - cy) / SIZE;
      // Keep inner medallion glyph + bindu + subtle inner ring (dist <= 0.345)
      if (dist > 0.345) continue;
      const r = srcRaw[idx] / 255;
      const g = srcRaw[idx + 1] / 255;
      const b = srcRaw[idx + 2] / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const glyphAlpha = smootherstep((lum - 0.52) / 0.24) * (1 - smootherstep((dist - 0.315) / 0.02));
      glyphBuf[idx] = 255;
      glyphBuf[idx + 1] = 255;
      glyphBuf[idx + 2] = 255;
      glyphBuf[idx + 3] = Math.round(glyphAlpha * 255);
    }
  }

  const cropR = Math.round(SIZE * 0.35);
  const glyphLayer = await sharp(glyphBuf, { raw: { width: SIZE, height: SIZE, channels: 4 } })
    .extract({
      left: Math.round(cx - cropR),
      top: Math.round(cy - cropR),
      width: cropR * 2,
      height: cropR * 2,
    })
    .resize(glyphSize, glyphSize, { kernel: 'lanczos3' })
    .png()
    .toBuffer();

  const ringSvg = Buffer.from(`
    <svg width="${SIZE}" height="${SIZE}" xmlns="http://www.w3.org/2000/svg">
      <circle cx="${SIZE / 2}" cy="${SIZE / 2}" r="${Math.round(diameterPx * 0.48)}" fill="none" stroke="#FFFFFF" stroke-width="26" stroke-opacity="0.95"/>
    </svg>
  `);

  const offset = Math.round((SIZE - glyphSize) / 2);
  return sharp(ringSvg)
    .composite([{ input: glyphLayer, left: offset, top: offset }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const [iosIcon, adaptiveFg, adaptiveMono, splashIcon] = await Promise.all([
    generateFullBleedIosIcon(),
    generateCircularMedallionRgba(656), // ~64% safe zone inside 1024px adaptive canvas
    generateMonochromeAdaptiveIcon(640),
    generateCircularMedallionRgba(740),
  ]);

  fs.writeFileSync(path.join(OUT_DIR, 'icon.png'), iosIcon);
  fs.writeFileSync(path.join(OUT_DIR, 'adaptive-icon-foreground.png'), adaptiveFg);
  fs.writeFileSync(path.join(OUT_DIR, 'adaptive-icon-monochrome.png'), adaptiveMono);
  fs.writeFileSync(path.join(OUT_DIR, 'splash-icon.png'), splashIcon);

  console.log('Generated store icons in', OUT_DIR);
})();
