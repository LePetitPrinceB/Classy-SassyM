import React, { useEffect, useRef } from 'react';
import { DynamicPalette } from '../types';

interface FluidWaveformProps {
  analyserRef: React.MutableRefObject<AnalyserNode | null>;
  bassEnergyRef: React.MutableRefObject<number>;
  isPlaying: boolean;
  palette: DynamicPalette;
}

export const FluidWaveform: React.FC<FluidWaveformProps> = ({
  analyserRef,
  bassEnergyRef,
  isPlaying,
  palette,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playingRef = useRef(isPlaying);
  const paletteRef = useRef(palette);

  playingRef.current = isPlaying;
  paletteRef.current = palette;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const CONTROL_POINTS = 68;
    const smoothUpper = new Float32Array(CONTROL_POINTS);
    const smoothSecond = new Float32Array(CONTROL_POINTS);
    let timeBuf = new Float32Array(1024);
    let freqBuf = new Uint8Array(256);

    let phase = 0;
    let lastTs = performance.now();
    let rafId = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(200, Math.floor(rect.width * dpr));
      const h = Math.max(80, Math.floor(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const drawSplinePath = (
      ptsX: Float32Array,
      ptsY: Float32Array,
      closeToBaselineY?: number
    ) => {
      const n = ptsX.length;
      if (n < 2) return;
      ctx.beginPath();
      if (closeToBaselineY !== undefined) {
        ctx.moveTo(ptsX[0], closeToBaselineY);
        ctx.lineTo(ptsX[0], ptsY[0]);
      } else {
        ctx.moveTo(ptsX[0], ptsY[0]);
      }

      // Catmull-Rom to cubic Bézier spline for ultra-smooth fluid motion
      for (let i = 0; i < n - 1; i++) {
        const x0 = ptsX[Math.max(0, i - 1)];
        const y0 = ptsY[Math.max(0, i - 1)];
        const x1 = ptsX[i];
        const y1 = ptsY[i];
        const x2 = ptsX[i + 1];
        const y2 = ptsY[i + 1];
        const x3 = ptsX[Math.min(n - 1, i + 2)];
        const y3 = ptsY[Math.min(n - 1, i + 2)];

        const cp1x = x1 + (x2 - x0) / 6;
        const cp1y = y1 + (y2 - y0) / 6;
        const cp2x = x2 - (x3 - x1) / 6;
        const cp2y = y2 - (y3 - y1) / 6;
        ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x2, y2);
      }

      if (closeToBaselineY !== undefined) {
        ctx.lineTo(ptsX[n - 1], closeToBaselineY);
        ctx.closePath();
      }
    };

    const xs = new Float32Array(CONTROL_POINTS);
    const ysPrimary = new Float32Array(CONTROL_POINTS);
    const ysMirror = new Float32Array(CONTROL_POINTS);
    const ysHarmonic = new Float32Array(CONTROL_POINTS);

    const render = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      phase += dt * (playingRef.current ? 2.6 : 0.85);

      const analyser = analyserRef.current;
      let bass = 0;

      if (analyser && playingRef.current) {
        if (timeBuf.length !== analyser.fftSize) {
          timeBuf = new Float32Array(analyser.fftSize);
        }
        if (freqBuf.length !== analyser.frequencyBinCount) {
          freqBuf = new Uint8Array(analyser.frequencyBinCount);
        }
        analyser.getFloatTimeDomainData(timeBuf);
        analyser.getByteFrequencyData(freqBuf);

        let bassSum = 0;
        const bins = Math.min(12, freqBuf.length);
        for (let b = 0; b < bins; b++) bassSum += freqBuf[b] / 255;
        bass = bins > 0 ? bassSum / bins : 0;
        bassEnergyRef.current = bass;
      } else {
        bassEnergyRef.current *= Math.exp(-5 * dt);
      }

      const w = canvas.width;
      const h = canvas.height;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const padX = 18 * dpr;
      const usableW = Math.max(10, w - padX * 2);
      const midY = h * 0.53;
      const maxAmp = h * 0.37;

      const smoothing = 1 - Math.exp(-(playingRef.current ? 18 : 6) * dt);

      for (let i = 0; i < CONTROL_POINTS; i++) {
        const u = i / (CONTROL_POINTS - 1);
        xs[i] = padX + u * usableW;
        // Organic edge taper window so ribbon dissolves naturally at left/right edges
        const windowEnv = Math.pow(Math.sin(Math.PI * u), 0.72);

        let targetVal = 0;
        let targetHarm = 0;

        if (analyser && playingRef.current) {
          const sampleIdx = Math.min(
            timeBuf.length - 1,
            Math.floor(u * (timeBuf.length - 1))
          );
          // Local 5-tap average for cleaner visual envelope without high-freq alias jitter
          let sAcc = 0;
          let count = 0;
          for (let k = -2; k <= 2; k++) {
            const idx = Math.max(0, Math.min(timeBuf.length - 1, sampleIdx + k * 3));
            sAcc += timeBuf[idx];
            count++;
          }
          const rawSample = sAcc / count;
          targetVal =
            rawSample * 1.95 * windowEnv +
            Math.sin(u * Math.PI * 5 + phase * 1.4) * (0.06 + bass * 0.22) * windowEnv;
          targetHarm =
            Math.sin(u * Math.PI * 7 - phase * 1.9) * (0.14 + bass * 0.34) * windowEnv +
            rawSample * 0.85 * windowEnv;
        } else {
          // Calm ambient breathing ribbon when paused or idle
          targetVal =
            Math.sin(u * Math.PI * 3.5 + phase) * 0.065 * windowEnv +
            Math.sin(u * Math.PI * 6 - phase * 0.7) * 0.03 * windowEnv;
          targetHarm =
            Math.cos(u * Math.PI * 4.5 - phase * 0.8) * 0.045 * windowEnv;
        }

        targetVal = Math.max(-1, Math.min(1, targetVal));
        targetHarm = Math.max(-1, Math.min(1, targetHarm));

        smoothUpper[i] += (targetVal - smoothUpper[i]) * smoothing;
        smoothSecond[i] += (targetHarm - smoothSecond[i]) * smoothing;

        ysPrimary[i] = midY - smoothUpper[i] * maxAmp;
        // Soft attenuated vertical reflection below horizon line
        ysMirror[i] = midY + Math.abs(smoothUpper[i]) * maxAmp * 0.44 + 2 * dpr;
        ysHarmonic[i] = midY - smoothSecond[i] * maxAmp * 0.76;
      }

      ctx.clearRect(0, 0, w, h);

      const pal = paletteRef.current;
      const acc = pal.accent;
      const acc2 = pal.accentSecondary;

      // Subtle horizon center line
      const lineGrad = ctx.createLinearGradient(padX, midY, w - padX, midY);
      lineGrad.addColorStop(0, 'rgba(255,255,255,0)');
      lineGrad.addColorStop(0.15, 'rgba(255,255,255,0.12)');
      lineGrad.addColorStop(0.85, 'rgba(255,255,255,0.12)');
      lineGrad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.strokeStyle = lineGrad;
      ctx.lineWidth = 1 * dpr;
      ctx.beginPath();
      ctx.moveTo(padX, midY);
      ctx.lineTo(w - padX, midY);
      ctx.stroke();

      // 1. Attenuated vertical mirror reflection fill + stroke
      const mirrorFill = ctx.createLinearGradient(0, midY, 0, h);
      mirrorFill.addColorStop(0, `rgba(${acc2.r}, ${acc2.g}, ${acc2.b}, 0.20)`);
      mirrorFill.addColorStop(1, `rgba(${acc2.r}, ${acc2.g}, ${acc2.b}, 0.0)`);
      drawSplinePath(xs, ysMirror, midY);
      ctx.fillStyle = mirrorFill;
      ctx.fill();

      drawSplinePath(xs, ysMirror);
      ctx.strokeStyle = `rgba(${acc2.r}, ${acc2.g}, ${acc2.b}, 0.32)`;
      ctx.lineWidth = 1.25 * dpr;
      ctx.stroke();

      // 2. Secondary harmonic ribbon
      const horizGrad2 = ctx.createLinearGradient(padX, 0, w - padX, 0);
      horizGrad2.addColorStop(0, `rgba(${acc2.r}, ${acc2.g}, ${acc2.b}, 0.08)`);
      horizGrad2.addColorStop(0.5, `rgba(${acc2.r}, ${acc2.g}, ${acc2.b}, 0.58)`);
      horizGrad2.addColorStop(1, `rgba(${acc2.r}, ${acc2.g}, ${acc2.b}, 0.08)`);
      drawSplinePath(xs, ysHarmonic);
      ctx.strokeStyle = horizGrad2;
      ctx.lineWidth = 1.5 * dpr;
      ctx.stroke();

      // 3. Primary ribbon aura fill
      const auraFill = ctx.createLinearGradient(0, midY - maxAmp, 0, midY + maxAmp * 0.5);
      auraFill.addColorStop(0, `rgba(${acc.r}, ${acc.g}, ${acc.b}, 0.34)`);
      auraFill.addColorStop(0.65, `rgba(${acc.r}, ${acc.g}, ${acc.b}, 0.08)`);
      auraFill.addColorStop(1, `rgba(${acc.r}, ${acc.g}, ${acc.b}, 0.0)`);
      drawSplinePath(xs, ysPrimary, midY);
      ctx.fillStyle = auraFill;
      ctx.fill();

      // 4. Primary luminous spline stroke with soft bloom
      const primaryStroke = ctx.createLinearGradient(padX, 0, w - padX, 0);
      primaryStroke.addColorStop(0, `rgba(${acc.r}, ${acc.g}, ${acc.b}, 0.25)`);
      primaryStroke.addColorStop(0.2, `rgb(${acc.r}, ${acc.g}, ${acc.b})`);
      primaryStroke.addColorStop(
        0.5,
        `rgb(${Math.min(255, acc.r + 48)}, ${Math.min(255, acc.g + 48)}, ${Math.min(255, acc.b + 48)})`
      );
      primaryStroke.addColorStop(0.8, `rgb(${acc2.r}, ${acc2.g}, ${acc2.b})`);
      primaryStroke.addColorStop(1, `rgba(${acc2.r}, ${acc2.g}, ${acc2.b}, 0.25)`);

      ctx.save();
      ctx.shadowColor = `rgba(${acc.r}, ${acc.g}, ${acc.b}, 0.55)`;
      ctx.shadowBlur = 12 * dpr;
      drawSplinePath(xs, ysPrimary);
      ctx.strokeStyle = primaryStroke;
      ctx.lineWidth = 2.4 * dpr;
      ctx.stroke();
      ctx.restore();

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  return (
    <div className="waveform-container">
      <canvas ref={canvasRef} className="waveform-canvas" />
    </div>
  );
};
