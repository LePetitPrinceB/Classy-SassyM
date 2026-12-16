export interface Point2D {
  x: number;
  y: number;
}

export interface ArtStroke {
  kind: 'wash' | 'detail' | 'contour';
  points: Point2D[]; // Normalized [0..1] coordinates
  color: string;
  width: number; // Normalized to 600px base canvas
  alpha: number;
}

export interface IllustrationPlan {
  baseTint: string;
  faithfulStrokes: ArtStroke[];
  vectorStrokes: ArtStroke[];
}

function chaikinSmooth(pts: Point2D[], passes = 2): Point2D[] {
  if (pts.length < 3) return pts;
  let current = pts;
  for (let p = 0; p < passes; p++) {
    const next: Point2D[] = [current[0]];
    for (let i = 0; i < current.length - 1; i++) {
      const a = current[i];
      const b = current[i + 1];
      next.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y });
      next.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
    }
    next.push(current[current.length - 1]);
    current = next;
  }
  return current;
}

function subsampleChain(pts: Point2D[], step: number): Point2D[] {
  if (pts.length <= 3) return pts;
  const out: Point2D[] = [pts[0]];
  for (let i = step; i < pts.length - 1; i += step) {
    out.push(pts[i]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function pathArcLength(pts: Point2D[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return len;
}

export async function buildCoverIllustration(
  dataUrl: string
): Promise<IllustrationPlan | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const W = 280;
        const H = 280;
        const canvas = document.createElement('canvas');
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, W, H);
        const raw = ctx.getImageData(0, 0, W, H).data;

        // 1. Edge-preserving bilateral filter (eliminates compression noise & micro-dots!)
        const smooth = new Float32Array(W * H * 3);
        let avgR = 0;
        let avgG = 0;
        let avgB = 0;

        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            const cIdx = (y * W + x) * 4;
            const cr = raw[cIdx];
            const cg = raw[cIdx + 1];
            const cb = raw[cIdx + 2];
            avgR += cr;
            avgG += cg;
            avgB += cb;

            let sr = 0;
            let sg = 0;
            let sb = 0;
            let wSum = 0;
            for (let dy = -2; dy <= 2; dy++) {
              const ny = Math.max(0, Math.min(H - 1, y + dy));
              for (let dx = -2; dx <= 2; dx++) {
                const nx = Math.max(0, Math.min(W - 1, x + dx));
                const nIdx = (ny * W + nx) * 4;
                const nr = raw[nIdx];
                const ng = raw[nIdx + 1];
                const nb = raw[nIdx + 2];
                const colorDist2 =
                  (nr - cr) * (nr - cr) +
                  (ng - cg) * (ng - cg) +
                  (nb - cb) * (nb - cb);
                const spatialW = dx === 0 && dy === 0 ? 1.0 : 1.0 / (1 + dx * dx + dy * dy);
                const rangeW = Math.exp(-colorDist2 / 1950.0);
                const w = spatialW * rangeW;
                sr += nr * w;
                sg += ng * w;
                sb += nb * w;
                wSum += w;
              }
            }
            const oIdx = (y * W + x) * 3;
            smooth[oIdx] = sr / wSum;
            smooth[oIdx + 1] = sg / wSum;
            smooth[oIdx + 2] = sb / wSum;
          }
        }

        const totalPx = W * H;
        const baseR = Math.round((avgR / totalPx) * 0.22 + 10);
        const baseG = Math.round((avgG / totalPx) * 0.22 + 12);
        const baseB = Math.round((avgB / totalPx) * 0.22 + 18);
        const baseTint = `rgb(${baseR}, ${baseG}, ${baseB})`;

        // 2. Multi-channel RGB Sobel structure tensor for true color & luminance boundaries
        const mag = new Float32Array(W * H);
        const dirX = new Float32Array(W * H);
        const dirY = new Float32Array(W * H);
        let maxMag = 1e-3;

        const px = (x: number, y: number, c: number) =>
          smooth[(Math.max(0, Math.min(H - 1, y)) * W + Math.max(0, Math.min(W - 1, x))) * 3 + c];

        for (let y = 1; y < H - 1; y++) {
          for (let x = 1; x < W - 1; x++) {
            let gxx = 0;
            let gyy = 0;
            let gxy = 0;
            for (let c = 0; c < 3; c++) {
              const gx =
                -px(x - 1, y - 1, c) +
                px(x + 1, y - 1, c) -
                2 * px(x - 1, y, c) +
                2 * px(x + 1, y, c) -
                px(x - 1, y + 1, c) +
                px(x + 1, y + 1, c);
              const gy =
                -px(x - 1, y - 1, c) -
                2 * px(x, y - 1, c) -
                px(x + 1, y - 1, c) +
                px(x - 1, y + 1, c) +
                2 * px(x, y + 1, c) +
                px(x + 1, y + 1, c);
              gxx += gx * gx;
              gyy += gy * gy;
              gxy += gx * gy;
            }
            const theta = 0.5 * Math.atan2(2 * gxy, gxx - gyy);
            const cosT = Math.cos(theta);
            const sinT = Math.sin(theta);
            const m = Math.sqrt(
              Math.max(
                0,
                0.5 * (gxx + gyy + (gxx - gyy) * Math.cos(2 * theta) + 2 * gxy * Math.sin(2 * theta))
              )
            );
            const idx = y * W + x;
            mag[idx] = m;
            dirX[idx] = cosT;
            dirY[idx] = sinT;
            if (m > maxMag) maxMag = m;
          }
        }

        // 3. Non-Maximum Suppression + Adaptive Hysteresis
        const nms = new Float32Array(W * H);
        const nonZero: number[] = [];
        for (let y = 2; y < H - 2; y++) {
          for (let x = 2; x < W - 2; x++) {
            const idx = y * W + x;
            const m = mag[idx];
            if (m <= 12) continue;
            const dx = Math.round(dirX[idx]);
            const dy = Math.round(dirY[idx]);
            const m1 = mag[(y + dy) * W + (x + dx)];
            const m2 = mag[(y - dy) * W + (x - dx)];
            if (m >= m1 && m >= m2) {
              nms[idx] = m;
              nonZero.push(m);
            }
          }
        }

        nonZero.sort((a, b) => a - b);
        const highT = nonZero.length > 0 ? nonZero[Math.floor(nonZero.length * 0.64)] : 42;
        const lowT = highT * 0.44;

        const edge = new Uint8Array(W * H);
        const queue: number[] = [];
        for (let i = 0; i < W * H; i++) {
          if (nms[i] >= highT) {
            edge[i] = 2;
            queue.push(i);
          } else if (nms[i] >= lowT) {
            edge[i] = 1;
          }
        }
        let qHead = 0;
        while (qHead < queue.length) {
          const cur = queue[qHead++];
          const cx = cur % W;
          const cy = (cur - cx) / W;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const ni = (cy + dy) * W + (cx + dx);
              if (edge[ni] === 1) {
                edge[ni] = 2;
                queue.push(ni);
              }
            }
          }
        }

        // 4. Long continuous directional curve chaining with 2-px gap bridging (NO short dot fragments!)
        const visited = new Uint8Array(W * H);
        const rawContours: { pts: Point2D[]; arcLen: number; color: string; lum: number }[] = [];

        const traceHalf = (sx: number, sy: number, prevDx: number, prevDy: number): Point2D[] => {
          const pts: Point2D[] = [];
          let cx = sx;
          let cy = sy;
          let pdx = prevDx;
          let pdy = prevDy;

          while (pts.length < 480) {
            let bestX = -1;
            let bestY = -1;
            let bestScore = -1e9;

            // Search 1-px neighbors first, then 2-px gap bridge if needed
            for (let radius = 1; radius <= 2; radius++) {
              for (let dy = -radius; dy <= radius; dy++) {
                for (let dx = -radius; dx <= radius; dx++) {
                  if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
                  const nx = cx + dx;
                  const ny = cy + dy;
                  if (nx < 2 || nx >= W - 2 || ny < 2 || ny >= H - 2) continue;
                  const ni = ny * W + nx;
                  if (edge[ni] !== 2 || visited[ni]) continue;

                  const stepLen = Math.hypot(dx, dy);
                  const align = pdx === 0 && pdy === 0 ? 1 : (dx * pdx + dy * pdy) / stepLen;
                  if (pdx !== 0 || pdy !== 0) {
                    if (align < (radius === 1 ? -0.15 : 0.45)) continue;
                  }
                  const score = align * 40 + nms[ni] * 0.15 - radius * 12;
                  if (score > bestScore) {
                    bestScore = score;
                    bestX = nx;
                    bestY = ny;
                  }
                }
              }
              if (bestX !== -1) break;
            }

            if (bestX === -1) break;
            visited[bestY * W + bestX] = 1;
            const len = Math.hypot(bestX - cx, bestY - cy);
            pdx = (bestX - cx) / len;
            pdy = (bestY - cy) / len;
            cx = bestX;
            cy = bestY;
            pts.push({ x: cx, y: cy });
          }
          return pts;
        };

        for (let y = 2; y < H - 2; y++) {
          for (let x = 2; x < W - 2; x++) {
            const idx = y * W + x;
            if (edge[idx] !== 2 || visited[idx]) continue;
            visited[idx] = 1;

            // Tangent is perpendicular to gradient normal
            const tx = -dirY[idx];
            const ty = dirX[idx];
            const fwd = traceHalf(x, y, tx, ty);
            const bwd = traceHalf(x, y, -tx, -ty);
            bwd.reverse();
            const full = [...bwd, { x, y }, ...fwd];

            // STRICT FILTER: discard any short fragment (< 18 px arc length) so NO dots ever appear!
            const arcLen = pathArcLength(full);
            if (full.length < 16 || arcLen < 18) continue;

            // Sample true color along the curve cleanly
            let rAcc = 0;
            let gAcc = 0;
            let bAcc = 0;
            let samples = 0;
            for (let k = 0; k < full.length; k += 3) {
              const p = full[k];
              const pi = (Math.round(p.y) * W + Math.round(p.x)) * 3;
              rAcc += smooth[pi];
              gAcc += smooth[pi + 1];
              bAcc += smooth[pi + 2];
              samples++;
            }
            let cr = rAcc / Math.max(1, samples);
            let cg = gAcc / Math.max(1, samples);
            let cb = bAcc / Math.max(1, samples);
            const lum = (0.299 * cr + 0.587 * cg + 0.114 * cb) / 255;
            const lift = lum < 0.25 ? 48 * (1 - lum / 0.25) : 10;
            cr = Math.min(255, Math.round(cr * 1.05 + lift));
            cg = Math.min(255, Math.round(cg * 1.05 + lift));
            cb = Math.min(255, Math.round(cb * 1.05 + lift));

            const simplified = subsampleChain(full, 4);
            const smoothed = chaikinSmooth(simplified, 3).map((pt) => ({
              x: pt.x / W,
              y: pt.y / H,
            }));

            rawContours.push({
              pts: smoothed,
              arcLen,
              color: `rgb(${cr}, ${cg}, ${cb})`,
              lum,
            });
          }
        }

        // Order contours from longest primary structural curves -> medium -> fine focal curves
        rawContours.sort((a, b) => b.arcLen - a.arcLen);
        const vectorStrokes: ArtStroke[] = rawContours.slice(0, 750).map((c, idx) => ({
          kind: 'contour',
          points: c.pts,
          color: c.color,
          width: idx < 80 ? 2.35 : idx < 260 ? 1.85 : 1.45,
          alpha: idx < 120 ? 0.96 : 0.88,
        }));

        // 5. Guided Flow Brushstrokes (coarse wash + medium detail) for 98% faithful painted portrait!
        const makeGuidedBrushLayer = (
          gridStep: number,
          strokeSteps: number,
          stepPx: number,
          brushWidth: number,
          alpha: number,
          kind: 'wash' | 'detail'
        ): ArtStroke[] => {
          const strokes: { stroke: ArtStroke; sortKey: number }[] = [];
          for (let gy = Math.floor(gridStep / 2); gy < H - 2; gy += gridStep) {
            for (let gx = Math.floor(gridStep / 2); gx < W - 2; gx += gridStep) {
              // Slight deterministic halton-like jitter to avoid mechanical grid look
              const jx = Math.round(
                Math.sin(gx * 12.9898 + gy * 78.233) * (gridStep * 0.32)
              );
              const jy = Math.round(
                Math.cos(gx * 39.346 + gy * 11.135) * (gridStep * 0.32)
              );
              let cx = Math.max(3, Math.min(W - 4, gx + jx));
              let cy = Math.max(3, Math.min(H - 4, gy + jy));

              const sIdx = (cy * W + cx) * 3;
              const sr = Math.round(smooth[sIdx]);
              const sg = Math.round(smooth[sIdx + 1]);
              const sb = Math.round(smooth[sIdx + 2]);

              const pts: Point2D[] = [{ x: cx / W, y: cy / H }];
              let prevTx = 0;
              let prevTy = 0;

              for (let s = 0; s < strokeSteps; s++) {
                const ix = Math.max(2, Math.min(W - 3, Math.round(cx)));
                const iy = Math.max(2, Math.min(H - 3, Math.round(cy)));
                const mIdx = iy * W + ix;

                // Follow local isophote (tangent to image gradient) so brushes hug real shapes!
                let tx = -dirY[mIdx];
                let ty = dirX[mIdx];
                if (mag[mIdx] < 8) {
                  // Gentle diagonal painterly flow in flat regions
                  tx = 0.82;
                  ty = -0.57;
                }
                if (s > 0 && tx * prevTx + ty * prevTy < 0) {
                  tx = -tx;
                  ty = -ty;
                }

                const nx = cx + tx * stepPx;
                const ny = cy + ty * stepPx;
                if (nx < 2 || nx >= W - 2 || ny < 2 || ny >= H - 2) break;

                // Stop brush before crossing into a totally different color region (keeps edges razor crisp!)
                const nRgbIdx = (Math.round(ny) * W + Math.round(nx)) * 3;
                const cDiff =
                  Math.abs(smooth[nRgbIdx] - sr) +
                  Math.abs(smooth[nRgbIdx + 1] - sg) +
                  Math.abs(smooth[nRgbIdx + 2] - sb);
                if (s >= 2 && cDiff > (kind === 'wash' ? 95 : 58)) break;

                cx = nx;
                cy = ny;
                prevTx = tx;
                prevTy = ty;
                pts.push({ x: cx / W, y: cy / H });
              }

              if (pts.length < 3) continue;
              const curved = chaikinSmooth(pts, 1);
              // Sweep organically from center-outward / top-left to bottom-right
              const distCenter = Math.hypot(gx / W - 0.5, gy / H - 0.5);
              strokes.push({
                stroke: {
                  kind,
                  points: curved,
                  color: `rgb(${sr}, ${sg}, ${sb})`,
                  width: brushWidth,
                  alpha,
                },
                sortKey: distCenter + (gy / H) * 0.35,
              });
            }
          }
          strokes.sort((a, b) => a.sortKey - b.sortKey);
          return strokes.map((s) => s.stroke);
        };

        const washStrokes = makeGuidedBrushLayer(14, 8, 3.0, 28, 0.88, 'wash');
        const mediumStrokes = makeGuidedBrushLayer(6, 7, 2.1, 11.5, 0.90, 'detail');
        const fineStrokes = makeGuidedBrushLayer(3, 6, 1.5, 5.0, 0.94, 'detail');

        // Interleave stages like a real illustrator for ultra-faithful smooth finish:
        const primarySketch = vectorStrokes.slice(0, Math.min(110, vectorStrokes.length));
        const secondaryInk = vectorStrokes.slice(
          Math.min(110, vectorStrokes.length),
          Math.min(360, vectorStrokes.length)
        );
        const finishingInk = vectorStrokes.slice(Math.min(360, vectorStrokes.length));

        const faithfulStrokes: ArtStroke[] = [
          ...primarySketch.map((s) => ({ ...s, alpha: 0.48 })),
          ...washStrokes,
          ...mediumStrokes,
          ...secondaryInk.map((s) => ({ ...s, width: 1.5, alpha: 0.72 })),
          ...fineStrokes,
          ...finishingInk.map((s) => ({ ...s, width: 1.25, alpha: 0.75 })),
          ...primarySketch.slice(0, 85).map((s) => ({ ...s, width: 1.55, alpha: 0.82 })),
        ];

        resolve({
          baseTint,
          faithfulStrokes,
          vectorStrokes,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}
