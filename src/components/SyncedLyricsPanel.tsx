import React, { useEffect, useMemo, useRef } from 'react';
import { MicVocal } from 'lucide-react';
import { DynamicPalette, LyricLine } from '../types';

interface SyncedLyricsPanelProps {
  lyrics: LyricLine[];
  lyricsSynced: boolean;
  lyricsSource: 'lrc-file' | 'embedded-synced' | 'embedded-plain' | 'none';
  currentTime: number;
  hasTrack: boolean;
  fileName: string;
  palette: DynamicPalette;
  onSeekToTime: (seconds: number) => void;
}

export const SyncedLyricsPanel: React.FC<SyncedLyricsPanelProps> = ({
  lyrics,
  lyricsSynced,
  lyricsSource,
  currentTime,
  hasTrack,
  fileName,
  palette,
  onSeekToTime,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const userScrollingUntilRef = useRef<number>(0);

  const activeIndex = useMemo(() => {
    if (!lyricsSynced || lyrics.length === 0) return -1;
    // Slight 0.14s lookahead so lyrics highlight right on vocal attack
    const t = currentTime + 0.14;
    let lo = 0;
    let hi = lyrics.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lyrics[mid].time <= t) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  }, [lyrics, lyricsSynced, currentTime]);

  useEffect(() => {
    if (!lyricsSynced || activeIndex < 0) return;
    if (performance.now() < userScrollingUntilRef.current) return;

    const container = containerRef.current;
    const activeEl = lineRefs.current[activeIndex];
    if (!container || !activeEl) return;

    const targetTop =
      activeEl.offsetTop - container.clientHeight * 0.38 + activeEl.clientHeight * 0.5;

    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: 'smooth',
    });
  }, [activeIndex, lyricsSynced]);

  const handleUserWheel = () => {
    // Let user inspect lyrics freely for 2.8s before auto-centering resumes
    userScrollingUntilRef.current = performance.now() + 2800;
  };

  if (lyrics.length === 0) {
    const baseLrcName = fileName
      ? `${fileName.replace(/\.[^.]+$/, '')}.lrc`
      : 'cancion.lrc';

    return (
      <div className="lyrics-panel lyrics-empty">
        <MicVocal size={30} strokeWidth={1.6} className="lyrics-empty-icon" />
        <p className="lyrics-empty-title">
          {hasTrack ? 'Sin letra sincronizada' : 'Letras sincronizadas'}
        </p>
        <p className="lyrics-empty-hint">
          {hasTrack
            ? `Incluye letra incrustada o coloca "${baseLrcName}" en la misma carpeta.`
            : 'Detecta automáticamente letras incrustadas (ID3 / FLAC) o archivos .lrc junto a la canción.'}
        </p>
      </div>
    );
  }

  return (
    <div className="lyrics-panel">
      <div className="lyrics-source-pill">
        <span
          className="lyrics-source-dot"
          style={{ backgroundColor: palette.accentCss }}
        />
        <span>
          {lyricsSource === 'lrc-file'
            ? lyricsSynced
              ? 'LRC sincronizado'
              : 'LRC'
            : lyricsSynced
            ? 'Letra sincronizada'
            : 'Letra'}
        </span>
      </div>

      <div
        ref={containerRef}
        className="lyrics-scroll"
        onWheel={handleUserWheel}
      >
        <div className="lyrics-spacer-top" />
        {lyrics.map((line, idx) => {
          if (!lyricsSynced) {
            return (
              <div key={idx} className="lyric-plain-line">
                {line.text}
              </div>
            );
          }

          const dist = activeIndex < 0 ? idx : Math.abs(idx - activeIndex);
          const isActive = idx === activeIndex;
          const isPast = activeIndex >= 0 && idx < activeIndex;
          const blurPx = isActive ? 0 : Math.min(3.4, 0.75 + dist * 0.62);
          const opacity = isActive
            ? 1
            : Math.max(0.2, 0.48 - dist * 0.075 - (isPast ? 0.04 : 0));

          return (
            <button
              key={`${idx}-${line.time}`}
              ref={(el) => {
                lineRefs.current[idx] = el;
              }}
              type="button"
              className={`lyric-sync-line ${isActive ? 'is-active' : ''} ${
                line.isBackground ? 'is-bg-vocal' : ''
              }`}
              style={
                {
                  '--lyric-blur': `${blurPx.toFixed(2)}px`,
                  '--lyric-opacity': opacity.toFixed(3),
                  '--lyric-glow': palette.accentGlowCss,
                } as React.CSSProperties
              }
              onClick={() => {
                userScrollingUntilRef.current = 0;
                onSeekToTime(line.time);
              }}
            >
              {line.text}
            </button>
          );
        })}
        <div className="lyrics-spacer-bottom" />
      </div>
    </div>
  );
};
