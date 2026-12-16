import React, { useEffect, useRef } from 'react';
import { Disc3 } from 'lucide-react';
import { DynamicPalette } from '../types';

interface VinylArtworkProps {
  coverDataUrl: string | null;
  title: string;
  isPlaying: boolean;
  showVinyl: boolean;
  palette: DynamicPalette;
  onOpenClick: () => void;
}

export const VinylArtwork: React.FC<VinylArtworkProps> = ({
  coverDataUrl,
  title,
  isPlaying,
  showVinyl,
  palette,
  onOpenClick,
}) => {
  const discRef = useRef<HTMLDivElement | null>(null);
  const playingRef = useRef(isPlaying);
  playingRef.current = isPlaying;

  // Interruptible physical angular inertia for the vinyl disc (accelerates on play, coasts to rest on pause)
  useEffect(() => {
    let angle = 0;
    let speed = 0; // deg / sec
    let lastTs = performance.now();
    let rafId = 0;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const targetSpeed = !reduced.matches && playingRef.current ? 46 : 0;
      speed += (targetSpeed - speed) * (1 - Math.exp(-5.5 * dt));
      if (Math.abs(speed) > 0.02) {
        angle = (angle + speed * dt) % 360;
        if (discRef.current) {
          discRef.current.style.transform = `rotate(${angle.toFixed(2)}deg)`;
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <div className="vinyl-stage">
      {showVinyl && (
        <div className="vinyl-disc-wrapper" aria-hidden="true">
          <div ref={discRef} className="vinyl-disc">
            <div className="vinyl-grooves" />
            <div className="vinyl-sheen" />
            <div
              className="vinyl-label"
              style={{
                background: coverDataUrl
                  ? `url("${coverDataUrl}") center/cover no-repeat`
                  : `radial-gradient(circle, ${palette.accentCss}, ${palette.accentSecondaryCss})`,
              }}
            >
              <div className="vinyl-spindle" />
            </div>
          </div>
        </div>
      )}

      <div
        className={`album-cover-frame ${isPlaying ? 'is-playing' : 'is-paused'}`}
        onClick={!coverDataUrl ? onOpenClick : undefined}
        role={!coverDataUrl ? 'button' : undefined}
        tabIndex={!coverDataUrl ? 0 : undefined}
        title={!coverDataUrl ? 'Abrir canción (O)' : title}
      >
        {coverDataUrl ? (
          <img
            src={coverDataUrl}
            alt={title}
            className="album-cover-img"
            draggable={false}
          />
        ) : (
          <div className="album-cover-placeholder">
            <div
              className="placeholder-orb"
              style={{
                background: `radial-gradient(circle at 35% 35%, ${palette.accentCss}, transparent 70%)`,
              }}
            />
            <Disc3 size={56} strokeWidth={1.4} className="placeholder-icon" />
            <span className="placeholder-cta">Abrir pista</span>
          </div>
        )}
      </div>
    </div>
  );
};
