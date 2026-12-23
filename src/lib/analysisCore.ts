import type { HistogramData, SharpnessMetrics } from '../types/photogramme';

export interface FrameAnalysisResult {
  metrics: SharpnessMetrics;
  histogram: HistogramData;
  dHash: string;
}

export function emptyFrameAnalysis(): FrameAnalysisResult {
  return {
    metrics: {
      score: 0,
      laplacianVar: 0,
      tenengradEnergy: 0,
      anisotropy: 0,
      meanLuma: 0,
      stdLuma: 0,
      isBlackOrFlat: true,
      rejectReason: 'black',
    },
    histogram: {
      luma: new Array(32).fill(0),
      r: new Array(32).fill(0),
      g: new Array(32).fill(0),
      b: new Array(32).fill(0),
    },
    dHash: '0000000000000000',
  };
}

/**
 * Pure, DOM-free pixel buffer analysis (runs identically inside Web Worker or main thread):
 * - Rec.709 luminance + 32-bin RGB/Luma histogram
 * - Second-order Laplacian variance
 * - Sobel Tenengrad gradient energy
 * - Structure tensor directional anisotropy
 * - 64-bit 9x8 area-averaged perceptual dHash
 */
export function analyzePixelBuffer(
  data: Uint8ClampedArray,
  w: number,
  h: number
): FrameAnalysisResult {
  if (w < 4 || h < 4 || data.length < w * h * 4) {
    return emptyFrameAnalysis();
  }

  const count = w * h;
  const luma = new Float32Array(count);
  const histL = new Uint32Array(32);
  const histR = new Uint32Array(32);
  const histG = new Uint32Array(32);
  const histB = new Uint32Array(32);

  let sumLuma = 0;
  for (let i = 0, p = 0; i < count; i++, p += 4) {
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    luma[i] = y;
    sumLuma += y;
    histL[y >= 255 ? 31 : (y >> 3)] += 1;
    histR[r >> 3] += 1;
    histG[g >> 3] += 1;
    histB[b >> 3] += 1;
  }

  const meanLuma = sumLuma / count;
  let varLumaSum = 0;
  for (let i = 0; i < count; i++) {
    const diff = luma[i] - meanLuma;
    varLumaSum += diff * diff;
  }
  const stdLuma = Math.sqrt(varLumaSum / count);

  let lapSum = 0;
  let lapSqSum = 0;
  let tenengradSum = 0;
  let jxxSum = 0;
  let jyySum = 0;
  let jxySum = 0;
  let interiorCount = 0;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    const prevRow = (y - 1) * w;
    const nextRow = (y + 1) * w;
    for (let x = 1; x < w - 1; x++) {
      const c = luma[row + x];
      const l = luma[row + x - 1];
      const r = luma[row + x + 1];
      const t = luma[prevRow + x];
      const b = luma[nextRow + x];

      const lap = t + b + l + r - 4 * c;
      lapSum += lap;
      lapSqSum += lap * lap;

      const tl = luma[prevRow + x - 1];
      const tr = luma[prevRow + x + 1];
      const bl = luma[nextRow + x - 1];
      const br = luma[nextRow + x + 1];

      const gx = -tl + tr - 2 * l + 2 * r - bl + br;
      const gy = -tl - 2 * t - tr + bl + 2 * b + br;
      const gx2 = gx * gx;
      const gy2 = gy * gy;
      tenengradSum += gx2 + gy2;

      jxxSum += gx2;
      jyySum += gy2;
      jxySum += gx * gy;
      interiorCount++;
    }
  }

  const invInterior = 1 / Math.max(1, interiorCount);
  const lapMean = lapSum * invInterior;
  const laplacianVar = Math.max(0, lapSqSum * invInterior - lapMean * lapMean);
  const tenengradEnergy = tenengradSum * invInterior;

  const jxx = jxxSum * invInterior;
  const jyy = jyySum * invInterior;
  const jxy = jxySum * invInterior;
  const trace = jxx + jyy;
  const diffTrace = jxx - jyy;
  const anisotropy =
    trace > 1e-4 ? Math.min(1, Math.sqrt(diffTrace * diffTrace + 4 * jxy * jxy) / trace) : 0;

  const lapScore = Math.min(1, Math.log1p(laplacianVar) / Math.log1p(1400));
  const tenScore = Math.min(1, Math.log1p(tenengradEnergy) / Math.log1p(22000));
  const combined = lapScore * 0.56 + tenScore * 0.36 + anisotropy * 0.08;
  const score = Math.max(1, Math.min(99, Math.round(combined * 100)));

  let rejectReason: 'black' | 'white' | 'flat' | undefined;
  if (meanLuma < 14 && stdLuma < 12) rejectReason = 'black';
  else if (meanLuma > 242 && stdLuma < 12) rejectReason = 'white';
  else if (stdLuma < 7) rejectReason = 'flat';

  let maxHist = 1;
  for (let i = 0; i < 32; i++) {
    if (histL[i] > maxHist) maxHist = histL[i];
    if (histR[i] > maxHist) maxHist = histR[i];
    if (histG[i] > maxHist) maxHist = histG[i];
    if (histB[i] > maxHist) maxHist = histB[i];
  }

  const normL = new Array<number>(32);
  const normR = new Array<number>(32);
  const normG = new Array<number>(32);
  const normB = new Array<number>(32);
  for (let i = 0; i < 32; i++) {
    normL[i] = Math.round((histL[i] / maxHist) * 100);
    normR[i] = Math.round((histR[i] / maxHist) * 100);
    normG[i] = Math.round((histG[i] / maxHist) * 100);
    normB[i] = Math.round((histB[i] / maxHist) * 100);
  }

  // Area-averaged 9x8 grid on luma buffer for 64-bit perceptual dHash
  const grid = new Float32Array(72);
  for (let gy = 0; gy < 8; gy++) {
    const y0 = Math.floor((gy * h) / 8);
    const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * h) / 8));
    for (let gx = 0; gx < 9; gx++) {
      const x0 = Math.floor((gx * w) / 9);
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * w) / 9));
      let acc = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy++) {
        const rowOff = yy * w;
        for (let xx = x0; xx < x1; xx++) {
          acc += luma[rowOff + xx];
          n++;
        }
      }
      grid[gy * 9 + gx] = n > 0 ? acc / n : 0;
    }
  }

  let dHash = '';
  let nibble = 0;
  let bitCount = 0;
  for (let gy = 0; gy < 8; gy++) {
    const rowOff = gy * 9;
    for (let gx = 0; gx < 8; gx++) {
      nibble = (nibble << 1) | (grid[rowOff + gx] > grid[rowOff + gx + 1] ? 1 : 0);
      bitCount++;
      if (bitCount === 4) {
        dHash += nibble.toString(16);
        nibble = 0;
        bitCount = 0;
      }
    }
  }

  return {
    metrics: {
      score,
      laplacianVar: Math.round(laplacianVar * 10) / 10,
      tenengradEnergy: Math.round(tenengradEnergy),
      anisotropy: Math.round(anisotropy * 100) / 100,
      meanLuma: Math.round(meanLuma),
      stdLuma: Math.round(stdLuma * 10) / 10,
      isBlackOrFlat: Boolean(rejectReason),
      rejectReason,
    },
    histogram: {
      luma: normL,
      r: normR,
      g: normG,
      b: normB,
    },
    dHash,
  };
}
