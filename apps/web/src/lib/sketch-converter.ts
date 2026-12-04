export interface SketchContentRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SketchConversionOptions {
  inputMode: 'photo' | 'line_sketch';
  framing: 'contain' | 'cover';
  strokeRadius: number;
  darkness: number;
  vignette: number;
  contentRect?: SketchContentRect;
  organicSeed?: number;
}

export const DEFAULT_SKETCH_CONVERSION_OPTIONS: SketchConversionOptions = {
  inputMode: 'photo',
  framing: 'contain',
  strokeRadius: 11,
  darkness: 0.94,
  vignette: 0.65,
};

function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 10000;
}

function organicHarmonic(u: number, v: number, seed: number): number {
  const p1 = (seed % 97) * 0.064;
  const p2 = ((seed * 7) % 101) * 0.062;
  const p3 = ((seed * 13) % 89) * 0.071;
  const w1 = Math.sin(u * 5.2 + v * 3.7 + p1);
  const w2 = Math.cos(u * 8.9 - v * 6.3 + p2);
  const w3 = Math.sin((u + v) * 11.4 + p3);
  return ((w1 * 0.5 + w2 * 0.32 + w3 * 0.18) * 0.032);
}

/**
 * Builds an organic border-melting envelope relative to the active `rect`
 * so both rectangular bounds and corners dissolve to 0 alpha like charcoal mist
 * while preserving the interior portrait core.
 */
export function buildOrganicBorderMeltMask(
  size: number,
  rect: SketchContentRect,
  vignetteStrength: number,
  seed = 17,
): Float64Array {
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

      let cornerFactor = 1;
      if (vs > 0) {
        const ax = Math.abs((u - 0.5) / 0.49);
        const ay = Math.abs((v - 0.47) / 0.51);
        const d = Math.pow(Math.pow(ax, 2.4) + Math.pow(ay, 2.4), 1 / 2.4) + 0.042 * (n / 0.032);
        const inner = 0.74 - 0.14 * vs;
        const outer = 1.00 - 0.03 * vs;
        const ovalFade = 1 - smootherstep(inner, outer, d);
        cornerFactor = vs >= 0.2 ? ovalFade : 1 - (vs / 0.2) * (1 - ovalFade);
      }

      mask[y * size + x] = rectFade * cornerFactor;
    }
  }

  return mask;
}

export function separableBoxBlurPass(
  input: Float64Array,
  size: number,
  radius: number,
): Float64Array {
  if (radius <= 0) return new Float64Array(input);
  const horiz = new Float64Array(size * size);
  const acc = new Float64Array(size + 1);

  for (let y = 0; y < size; y += 1) {
    const row = y * size;
    acc[0] = 0;
    for (let x = 0; x < size; x += 1) {
      acc[x + 1] = acc[x] + input[row + x];
    }
    for (let x = 0; x < size; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(size - 1, x + radius);
      horiz[row + x] = (acc[x1 + 1] - acc[x0]) / (x1 - x0 + 1);
    }
  }

  const out = new Float64Array(size * size);
  for (let x = 0; x < size; x += 1) {
    acc[0] = 0;
    for (let y = 0; y < size; y += 1) {
      acc[y + 1] = acc[y] + horiz[y * size + x];
    }
    for (let y = 0; y < size; y += 1) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(size - 1, y + radius);
      out[y * size + x] = (acc[y1 + 1] - acc[y0]) / (y1 - y0 + 1);
    }
  }
  return out;
}

export function gaussianApproxBlur(
  input: Float64Array,
  size: number,
  radius: number,
): Float64Array {
  let buf = separableBoxBlurPass(input, size, radius);
  buf = separableBoxBlurPass(buf, size, radius);
  return separableBoxBlurPass(buf, size, radius);
}

export function dilateBinary(mask: Uint8Array, size: number, radius: number): Uint8Array {
  const horiz = new Uint8Array(size * size);
  const rowAcc = new Int32Array(size + 1);

  for (let y = 0; y < size; y += 1) {
    const row = y * size;
    rowAcc[0] = 0;
    for (let x = 0; x < size; x += 1) {
      rowAcc[x + 1] = rowAcc[x] + (mask[row + x] ? 1 : 0);
    }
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
    for (let y = 0; y < size; y += 1) {
      colAcc[y + 1] = colAcc[y] + (horiz[y * size + x] ? 1 : 0);
    }
    for (let y = 0; y < size; y += 1) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(size - 1, y + radius);
      out[y * size + x] = colAcc[y1 + 1] - colAcc[y0] > 0 ? 1 : 0;
    }
  }
  return out;
}

export function erodeBinary(mask: Uint8Array, size: number, radius: number): Uint8Array {
  const total = size * size;
  const inv = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) {
    inv[i] = mask[i] ? 0 : 1;
  }
  const dilInv = dilateBinary(inv, size, radius);
  const out = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) {
    out[i] = dilInv[i] ? 0 : 1;
  }
  return out;
}

export function floodFillInterior(mask: Uint8Array, size: number): Uint8Array {
  const total = size * size;
  const exterior = new Uint8Array(total);
  const queue = new Int32Array(total);
  let tail = 0;

  const enqueueIfBg = (idx: number) => {
    if (!mask[idx] && !exterior[idx]) {
      exterior[idx] = 1;
      queue[tail] = idx;
      tail += 1;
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
    const idx = queue[head];
    head += 1;
    const y = (idx / size) | 0;
    const x = idx % size;
    if (x > 0) enqueueIfBg(idx - 1);
    if (x + 1 < size) enqueueIfBg(idx + 1);
    if (y > 0) enqueueIfBg(idx - size);
    if (y + 1 < size) enqueueIfBg(idx + size);
  }

  const out = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) {
    out[i] = exterior[i] ? 0 : 1;
  }
  return out;
}

export function morphologicalClosedInteriorMask(
  inkMap: Float64Array,
  size: number,
  threshold: number,
  dilateRadius: number,
  erodeRadius: number,
): Float64Array {
  const total = size * size;
  const binary = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) {
    binary[i] = inkMap[i] > threshold ? 1 : 0;
  }
  const dilated = dilateBinary(binary, size, dilateRadius);
  const filled = floodFillInterior(dilated, size);
  const eroded = erodeBinary(filled, size, erodeRadius);
  const out = new Float64Array(total);
  for (let i = 0; i < total; i += 1) {
    out[i] = eroded[i] ? 1 : 0;
  }
  return out;
}

/**
 * Pure pixel-buffer converter that transforms an RGBA `size x size` image into:
 * - `lightAlpha`: pencil stroke alpha mask for light themes (`mask-<id>.png`)
 * - `darkAlpha`: positive Chiaroscuro glow alpha mask for dark themes (`mask-dark-<id>.png`)
 */
export function computeSketchAlphaMaps(
  rgba: Uint8ClampedArray,
  size: number,
  options: SketchConversionOptions = DEFAULT_SKETCH_CONVERSION_OPTIONS,
): { lightAlpha: Uint8Array; darkAlpha: Uint8Array } {
  const total = size * size;
  const lumaMap = new Float64Array(total);
  const hist = new Int32Array(256);

  const vignetteStrength = Math.max(0, Math.min(1, options.vignette));
  const rect = options.contentRect ?? { x: 0, y: 0, width: size, height: size };
  const rx0 = Math.max(0, Math.min(size - 1, Math.round(rect.x)));
  const ry0 = Math.max(0, Math.min(size - 1, Math.round(rect.y)));
  const rx1 = Math.max(rx0 + 1, Math.min(size, Math.round(rect.x + rect.width)));
  const ry1 = Math.max(ry0 + 1, Math.min(size, Math.round(rect.y + rect.height)));

  const meltStrength =
    options.inputMode === 'photo'
      ? vignetteStrength
      : Math.max(0.25, vignetteStrength * 0.5);
  const edgeMasks = buildOrganicBorderMeltMask(
    size,
    { x: rx0, y: ry0, width: rx1 - rx0, height: ry1 - ry0 },
    meltStrength,
    options.organicSeed ?? 17,
  );

  let histCount = 0;
  for (let y = 0; y < size; y += 1) {
    const insideY = y >= ry0 && y < ry1;
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      const idx = i * 4;
      const alpha = rgba[idx + 3] / 255;
      const r = rgba[idx] / 255;
      const g = rgba[idx + 1] / 255;
      const b = rgba[idx + 2] / 255;
      const luma = (0.299 * r + 0.587 * g + 0.114 * b) * alpha + (1 - alpha);
      lumaMap[i] = luma;
      if (insideY && x >= rx0 && x < rx1) {
        const bin = Math.max(0, Math.min(255, Math.round(luma * 255)));
        hist[bin] += 1;
        histCount += 1;
      }
    }
  }

  const inkMap = new Float64Array(total);

  if (options.inputMode === 'photo') {
    // 2nd to 98th percentile contrast normalization over active content rect
    const effectiveTotal = Math.max(1, histCount);
    const lowTarget = effectiveTotal * 0.02;
    const highTarget = effectiveTotal * 0.98;
    let cum = 0;
    let lowBin = 0;
    let highBin = 255;
    for (let b = 0; b < 256; b += 1) {
      cum += hist[b];
      if (cum < lowTarget) lowBin = b;
      if (cum <= highTarget) highBin = b;
    }
    const lowL = lowBin / 255;
    const spanL = Math.max(0.18, highBin / 255 - lowL);

    const normL = new Float64Array(total);
    const inv = new Float64Array(total);
    for (let i = 0; i < total; i += 1) {
      const normalized = Math.max(0, Math.min(1, (lumaMap[i] - lowL) / spanL));
      normL[i] = normalized;
      inv[i] = 1 - normalized;
    }

    const strokeRadius = Math.max(4, Math.min(24, Math.round(options.strokeRadius)));
    const blurInv = gaussianApproxBlur(inv, size, strokeRadius);
    const darknessThreshold = Math.max(0.75, Math.min(0.99, options.darkness));

    for (let i = 0; i < total; i += 1) {
      const denomDodge = Math.max(0.015, 1 - blurInv[i]);
      const dodge = Math.min(1, normL[i] / denomDodge);
      const rawInk = Math.max(0, Math.min(1, (darknessThreshold - dodge) / 0.56));
      const curved = rawInk > 0 ? Math.pow(rawInk, 0.84) : 0;
      inkMap[i] = Math.max(0, Math.min(1, curved * edgeMasks[i]));
    }
  } else {
    for (let i = 0; i < total; i += 1) {
      const rawInk = Math.max(0, Math.min(1, (0.9 - lumaMap[i]) / 0.68));
      const curved = rawInk > 0 ? Math.pow(rawInk, 0.8) : 0;
      inkMap[i] = Math.max(0, Math.min(1, curved * edgeMasks[i]));
    }
  }

  const lightAlpha = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) {
    lightAlpha[i] = Math.max(0, Math.min(255, Math.round(inkMap[i] * 255)));
  }

  // Dark-mode Positive Chiaroscuro mask (computed after organic border melt so no rectangular frame closes)
  const fgClosed = morphologicalClosedInteriorMask(inkMap, size, 0.08, 10, 8);
  const core = gaussianApproxBlur(fgClosed, size, 9);
  const halo = gaussianApproxBlur(fgClosed, size, 36);
  const darkAlpha = new Uint8Array(total);

  for (let i = 0; i < total; i += 1) {
    const aura = Math.min(1, Math.max(core[i], halo[i] * 0.58));
    const glowMelt = edgeMasks[i] > 0 ? Math.pow(edgeMasks[i], 1.1) : 0;
    const darkVal = Math.max(0, Math.min(1, aura - inkMap[i] * 0.94)) * glowMelt;
    darkAlpha[i] = Math.max(0, Math.min(255, Math.round(darkVal * 255)));
  }

  return { lightAlpha, darkAlpha };
}

function alphaMapToMaskPngBlob(alpha: Uint8Array, size: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser 2D canvas is unavailable.');
  }
  const imgData = ctx.createImageData(size, size);
  const data = imgData.data;
  for (let i = 0; i < size * size; i += 1) {
    const idx = i * 4;
    data[idx] = 0;
    data[idx + 1] = 0;
    data[idx + 2] = 0;
    data[idx + 3] = alpha[i];
  }
  ctx.putImageData(imgData, 0, 0);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode PNG mask.'));
    }, 'image/png');
  });
}

function loadFileAsImage(file: File): Promise<{ img: HTMLImageElement; objectUrl: string }> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, objectUrl });
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Unable to read image "${file.name}".`));
    };
    img.src = objectUrl;
  });
}

export interface ConvertedSketchBlobs {
  lightMaskBlob: Blob;
  darkMaskBlob: Blob;
  lightPreviewUrl: string;
  darkPreviewUrl: string;
}

export async function convertImageFileToSketchMasks(
  file: File,
  options: SketchConversionOptions = DEFAULT_SKETCH_CONVERSION_OPTIONS,
): Promise<ConvertedSketchBlobs> {
  const TARGET_SIZE = 768;
  const { img, objectUrl } = await loadFileAsImage(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = TARGET_SIZE;
    canvas.height = TARGET_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser 2D canvas is unavailable.');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, TARGET_SIZE, TARGET_SIZE);

    const iw = Math.max(1, img.naturalWidth || img.width);
    const ih = Math.max(1, img.naturalHeight || img.height);
    const scale =
      options.framing === 'cover'
        ? Math.max(TARGET_SIZE / iw, TARGET_SIZE / ih)
        : Math.min(TARGET_SIZE / iw, TARGET_SIZE / ih);
    const drawW = iw * scale;
    const drawH = ih * scale;
    const drawX = (TARGET_SIZE - drawW) * 0.5;
    const drawY = (TARGET_SIZE - drawH) * 0.5;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const ix = Math.max(0, Math.min(TARGET_SIZE - 1, Math.round(drawX)));
    const iy = Math.max(0, Math.min(TARGET_SIZE - 1, Math.round(drawY)));
    const ixEnd = Math.max(ix + 1, Math.min(TARGET_SIZE, Math.round(drawX + drawW)));
    const iyEnd = Math.max(iy + 1, Math.min(TARGET_SIZE, Math.round(drawY + drawH)));
    const iw2 = ixEnd - ix;
    const ih2 = iyEnd - iy;
    ctx.drawImage(img, ix, iy, iw2, ih2);

    // Clamp-pad photo border strips into letterbox margins before blur so Color-Dodge never creates a border line
    ctx.imageSmoothingEnabled = false;
    if (ix > 0) {
      ctx.drawImage(canvas, ix, iy, 1, ih2, 0, iy, ix, ih2);
    }
    if (ixEnd < TARGET_SIZE) {
      ctx.drawImage(canvas, ixEnd - 1, iy, 1, ih2, ixEnd, iy, TARGET_SIZE - ixEnd, ih2);
    }
    if (iy > 0) {
      ctx.drawImage(canvas, 0, iy, TARGET_SIZE, 1, 0, 0, TARGET_SIZE, iy);
    }
    if (iyEnd < TARGET_SIZE) {
      ctx.drawImage(canvas, 0, iyEnd - 1, TARGET_SIZE, 1, 0, iyEnd, TARGET_SIZE, TARGET_SIZE - iyEnd);
    }

    const imageData = ctx.getImageData(0, 0, TARGET_SIZE, TARGET_SIZE);
    const { lightAlpha, darkAlpha } = computeSketchAlphaMaps(imageData.data, TARGET_SIZE, {
      ...options,
      contentRect: { x: ix, y: iy, width: iw2, height: ih2 },
      organicSeed: hashSeed(file.name),
    });

    const [lightMaskBlob, darkMaskBlob] = await Promise.all([
      alphaMapToMaskPngBlob(lightAlpha, TARGET_SIZE),
      alphaMapToMaskPngBlob(darkAlpha, TARGET_SIZE),
    ]);

    return {
      lightMaskBlob,
      darkMaskBlob,
      lightPreviewUrl: URL.createObjectURL(lightMaskBlob),
      darkPreviewUrl: URL.createObjectURL(darkMaskBlob),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
