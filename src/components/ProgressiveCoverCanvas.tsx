import React, { useEffect, useRef, useState } from 'react';
import { Disc3 } from 'lucide-react';
import {
  ArtStroke,
  buildCoverIllustration,
  IllustrationPlan,
  Point2D,
} from '../utils/coverArtist';
import { DrawingStyle, DynamicPalette } from '../types';

interface ProgressiveCoverCanvasProps {
  coverDataUrl: string | null;
  progress: number; // 0..1
  isPlaying: boolean;
  styleMode: DrawingStyle;
  showPercent: boolean;
  palette: DynamicPalette;
}

const INTERNAL_SIDE = 600;

function drawSmoothStroke(
  ctx: CanvasRenderingContext2D,
  stroke: ArtStroke,
  side: number,
  partialFraction = 1
) {
  const pts = stroke.points;
  if (pts.length < 2) return;

  const maxIdx =
    partialFraction >= 0.999
      ? pts.length - 1
      : Math.max(1, Math.floor((pts.length - 1) * partialFraction));

  ctx.save();
  ctx.globalAlpha = stroke.alpha;
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = stroke.width * (side / 600);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  ctx.moveTo(pts[0].x * side, pts[0].y * side);

  if (maxIdx === 1) {
    ctx.lineTo(pts[1].x * side, pts[1].y * side);
  } else {
    for (let i = 1; i < maxIdx; i++) {
      const xc = ((pts[i].x + pts[i + 1].x) * 0.5) * side;
      const yc = ((pts[i].y + pts[i + 1].y) * 0.5) * side;
      ctx.quadraticCurveTo(pts[i].x * side, pts[i].y * side, xc, yc);
    }
    ctx.lineTo(pts[maxIdx].x * side, pts[maxIdx].y * side);
  }

  ctx.stroke();
  ctx.restore();
}

export const ProgressiveCoverCanvas: React.FC<ProgressiveCoverCanvasProps> = ({
  coverDataUrl,
  progress,
  isPlaying,
  styleMode,
  showPercent,
  palette,
}) => {
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bufferCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawnCountRef = useRef<number>(0);
  const [plan, setPlan] = useState<IllustrationPlan | null>(null);
  const [analyzing, setAnalyzing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    drawnCountRef.current = 0;

    if (!coverDataUrl) {
      setPlan(null);
      setAnalyzing(false);
      return;
    }

    setAnalyzing(true);
    buildCoverIllustration(coverDataUrl).then((result) => {
      if (cancelled) return;
      setPlan(result);
      setAnalyzing(false);
    });

    return () => {
      cancelled = true;
    };
  }, [coverDataUrl]);

  // Reset persistent offscreen buffer when plan or styleMode changes
  useEffect(() => {
    if (!bufferCanvasRef.current) {
      bufferCanvasRef.current = document.createElement('canvas');
      bufferCanvasRef.current.width = INTERNAL_SIDE;
      bufferCanvasRef.current.height = INTERNAL_SIDE;
    }
    const bctx = bufferCanvasRef.current.getContext('2d');
    if (bctx) {
      bctx.fillStyle = plan ? plan.baseTint : '#0c101a';
      bctx.fillRect(0, 0, INTERNAL_SIDE, INTERNAL_SIDE);
    }
    drawnCountRef.current = 0;
  }, [plan, styleMode]);

  // Incremental progressive stroke rendering synchronized to song progress
  useEffect(() => {
    const display = displayCanvasRef.current;
    const buffer = bufferCanvasRef.current;
    if (!display || !buffer || !plan) return;

    const dctx = display.getContext('2d');
    const bctx = buffer.getContext('2d');
    if (!dctx || !bctx) return;

    const strokes =
      styleMode === 'faithful' ? plan.faithfulStrokes : plan.vectorStrokes;
    const total = strokes.length;
    if (total === 0) return;

    const clamped = Math.max(0, Math.min(1, progress));
    const exactTarget = clamped * total;
    const completedTarget = Math.min(total, Math.floor(exactTarget));
    const subStrokeFrac = exactTarget - completedTarget;

    // If user seeked backward, reset buffer and swiftly replay completed strokes
    if (completedTarget < drawnCountRef.current) {
      bctx.fillStyle = plan.baseTint;
      bctx.fillRect(0, 0, INTERNAL_SIDE, INTERNAL_SIDE);
      drawnCountRef.current = 0;
    }

    while (drawnCountRef.current < completedTarget) {
      drawSmoothStroke(bctx, strokes[drawnCountRef.current], INTERNAL_SIDE, 1);
      drawnCountRef.current += 1;
    }

    // Composite completed buffer onto display canvas
    dctx.clearRect(0, 0, INTERNAL_SIDE, INTERNAL_SIDE);
    dctx.drawImage(buffer, 0, 0);

    // Draw the currently active stroke in-progress + luminous artist stylus tip
    if (completedTarget < total && subStrokeFrac > 0.02) {
      const activeStroke = strokes[completedTarget];
      drawSmoothStroke(dctx, activeStroke, INTERNAL_SIDE, subStrokeFrac);

      if (isPlaying) {
        const pts = activeStroke.points;
        const tipIdx = Math.min(
          pts.length - 1,
          Math.max(0, Math.floor((pts.length - 1) * subStrokeFrac))
        );
        const tip: Point2D = pts[tipIdx];
        const tx = tip.x * INTERNAL_SIDE;
        const ty = tip.y * INTERNAL_SIDE;

        const grad = dctx.createRadialGradient(tx, ty, 0, tx, ty, 16);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
        grad.addColorStop(0.35, palette.accentCss);
        grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        dctx.save();
        dctx.fillStyle = grad;
        dctx.beginPath();
        dctx.arc(tx, ty, 16, 0, Math.PI * 2);
        dctx.fill();
        dctx.restore();
      }
    }
  }, [plan, progress, isPlaying, styleMode, palette.accentCss]);

  return (
    <div className="cover-draw-card">
      {coverDataUrl && plan ? (
        <canvas
          ref={displayCanvasRef}
          width={INTERNAL_SIDE}
          height={INTERNAL_SIDE}
          className="cover-draw-canvas"
        />
      ) : (
        <div className="cover-draw-empty">
          <Disc3 size={36} strokeWidth={1.6} className="empty-disc-icon" />
          <span>
            {analyzing
              ? 'Preparando lienzo artístico…'
              : coverDataUrl
              ? 'Sin trazos disponibles'
              : 'Lienzo de portada'}
          </span>
        </div>
      )}

      {showPercent && coverDataUrl && plan && (
        <div className="cover-draw-badge tabular-nums">
          {(Math.max(0, Math.min(1, progress)) * 100).toFixed(0)}%
        </div>
      )}
    </div>
  );
};
