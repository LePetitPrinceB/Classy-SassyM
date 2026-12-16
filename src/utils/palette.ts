import { DynamicPalette, RGB } from '../types';

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): RGB {
  if (s === 0) {
    const v = clampByte(l * 255);
    return { r: v, g: v, b: v };
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: clampByte(hue2rgb(p, q, h + 1 / 3) * 255),
    g: clampByte(hue2rgb(p, q, h) * 255),
    b: clampByte(hue2rgb(p, q, h - 1 / 3) * 255),
  };
}

function ensureReadableAccent(c: RGB): RGB {
  const [h, s, l] = rgbToHsl(c.r, c.g, c.b);
  const boostedS = Math.max(0.52, Math.min(0.95, s * 1.15));
  const boostedL = Math.max(0.62, Math.min(0.76, l < 0.62 ? 0.65 : l));
  return hslToRgb(h, boostedS, boostedL);
}

function buildPaletteFromFour(c0: RGB, c1: RGB, c2: RGB, c3: RGB): DynamicPalette {
  const accent = ensureReadableAccent(c0);
  const accentSecondary = ensureReadableAccent(c1);
  // Hue-tinted secondary text (never flat gray on colored glass)
  const mutedR = clampByte(188 + (accent.r - 128) * 0.16);
  const mutedG = clampByte(194 + (accent.g - 128) * 0.16);
  const mutedB = clampByte(206 + (accent.b - 128) * 0.16);

  return {
    c0,
    c1,
    c2,
    c3,
    accent,
    accentSecondary,
    accentCss: `rgb(${accent.r}, ${accent.g}, ${accent.b})`,
    accentSecondaryCss: `rgb(${accentSecondary.r}, ${accentSecondary.g}, ${accentSecondary.b})`,
    accentGlowCss: `rgba(${accent.r}, ${accent.g}, ${accent.b}, 0.34)`,
    textMutedCss: `rgba(${mutedR}, ${mutedG}, ${mutedB}, 0.76)`,
  };
}

export const DEFAULT_PALETTE: DynamicPalette = buildPaletteFromFour(
  { r: 236, g: 158, b: 118 },
  { r: 124, g: 108, b: 226 },
  { r: 34, g: 46, b: 84 },
  { r: 192, g: 82, b: 146 }
);

export async function extractPaletteFromImage(
  dataUrl: string | null
): Promise<DynamicPalette> {
  if (!dataUrl) return DEFAULT_PALETTE;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const side = 48;
        const canvas = document.createElement('canvas');
        canvas.width = side;
        canvas.height = side;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(DEFAULT_PALETTE);
          return;
        }
        ctx.drawImage(img, 0, 0, side, side);
        const data = ctx.getImageData(0, 0, side, side).data;

        interface Bucket {
          weight: number;
          rSum: number;
          gSum: number;
          bSum: number;
          hueBin: number;
        }
        const buckets: Bucket[] = Array.from({ length: 18 }, (_, i) => ({
          weight: 0,
          rSum: 0,
          gSum: 0,
          bSum: 0,
          hueBin: i,
        }));

        let allR = 0;
        let allG = 0;
        let allB = 0;
        let count = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 128) continue;

          allR += r;
          allG += g;
          allB += b;
          count++;

          const [h, s, l] = rgbToHsl(r, g, b);
          if (l < 0.07 || l > 0.94) continue;
          const vibrancy = (0.25 + s * 1.45) * (1 - Math.abs(l - 0.52) * 1.15);
          const w = Math.max(0.05, vibrancy);
          const bin = Math.min(17, Math.floor(h * 18));
          buckets[bin].weight += w;
          buckets[bin].rSum += r * w;
          buckets[bin].gSum += g * w;
          buckets[bin].bSum += b * w;
        }

        buckets.sort((a, b) => b.weight - a.weight);
        const picked: RGB[] = [];
        const usedBins: number[] = [];

        for (const b of buckets) {
          if (b.weight <= 0.01) break;
          const tooClose = usedBins.some((ub) => {
            const diff = Math.abs(ub - b.hueBin);
            return Math.min(diff, 18 - diff) < 2;
          });
          if (tooClose && picked.length < 3) continue;
          picked.push({
            r: clampByte(b.rSum / b.weight),
            g: clampByte(b.gSum / b.weight),
            b: clampByte(b.bSum / b.weight),
          });
          usedBins.push(b.hueBin);
          if (picked.length === 4) break;
        }

        const avg: RGB =
          count > 0
            ? {
                r: clampByte(allR / count),
                g: clampByte(allG / count),
                b: clampByte(allB / count),
              }
            : { r: 92, g: 112, b: 168 };

        while (picked.length < 4) {
          const [h, s, l] = rgbToHsl(avg.r, avg.g, avg.b);
          const shift = (picked.length * 0.16) % 1;
          picked.push(
            hslToRgb((h + shift) % 1, Math.max(0.35, s), Math.min(0.68, Math.max(0.24, l)))
          );
        }

        resolve(buildPaletteFromFour(picked[0], picked[1], picked[2], picked[3]));
      } catch {
        resolve(DEFAULT_PALETTE);
      }
    };
    img.onerror = () => resolve(DEFAULT_PALETTE);
    img.src = dataUrl;
  });
}
