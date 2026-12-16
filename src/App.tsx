import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Disc3,
  FolderOpen,
  ListMusic,
  Minus,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Settings2,
  Shuffle,
  SkipBack,
  SkipForward,
  Square,
  Upload,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AmbientShader } from './components/AmbientShader';
import { FluidWaveform } from './components/FluidWaveform';
import { ProgressiveCoverCanvas } from './components/ProgressiveCoverCanvas';
import { SettingsPopover } from './components/SettingsPopover';
import { SyncedLyricsPanel } from './components/SyncedLyricsPanel';
import { VinylArtwork } from './components/VinylArtwork';
import {
  DynamicPalette,
  PlayerSettings,
  RepeatMode,
  TrackPayload,
} from './types';
import { DEFAULT_PALETTE, extractPaletteFromImage } from './utils/palette';

const SETTINGS_KEY = 'classy_sassy_m_settings_v1';

function loadSavedSettings(): PlayerSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        showDrawingPercent: Boolean(parsed.showDrawingPercent ?? false),
        drawingStyle: parsed.drawingStyle === 'vector' ? 'vector' : 'faithful',
        spinningVinyl: parsed.spinningVinyl !== false,
        ambientIntensity:
          parsed.ambientIntensity === 'subtle' || parsed.ambientIntensity === 'vivid'
            ? parsed.ambientIntensity
            : 'balanced',
      };
    }
  } catch {
    // Default settings fallback
  }
  return {
    showDrawingPercent: false,
    drawingStyle: 'faithful',
    spinningVinyl: true,
    ambientIntensity: 'balanced',
  };
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const App: React.FC = () => {
  const [track, setTrack] = useState<TrackPayload | null>(null);
  const [palette, setPalette] = useState<DynamicPalette>(DEFAULT_PALETTE);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('none');

  const [volume, setVolume] = useState(100);
  const [muted, setMuted] = useState(false);

  const [isDraggingSeek, setIsDraggingSeek] = useState(false);
  const [dragSeekFraction, setDragSeekFraction] = useState(0);

  const [settings, setSettings] = useState<PlayerSettings>(loadSavedSettings);
  const [showSettings, setShowSettings] = useState(false);
  const [showQueue, setShowQueue] = useState(false);
  const [isFileDragOver, setIsFileDragOver] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceWiredRef = useRef(false);
  const bassEnergyRef = useRef(0);

  const scrubberRef = useRef<HTMLDivElement | null>(null);
  const volSliderRef = useRef<HTMLDivElement | null>(null);

  const ensureWebAudio = useCallback(() => {
    const audioEl = audioRef.current;
    if (!audioEl) return;
    if (!audioCtxRef.current) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      audioCtxRef.current = new Ctx();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    if (!sourceWiredRef.current) {
      try {
        const src = ctx.createMediaElementSource(audioEl);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0.78;
        src.connect(analyser);
        analyser.connect(ctx.destination);
        analyserRef.current = analyser;
        sourceWiredRef.current = true;
      } catch {
        // Already wired
      }
    }
  }, []);

  const applyLoadedTrack = useCallback(
    async (payload: TrackPayload | null) => {
      if (!payload) return;
      setTrack(payload);
      setCurrentTime(0);
      setDuration(0);

      const nextPalette = await extractPaletteFromImage(payload.coverDataUrl);
      setPalette(nextPalette);

      const audioEl = audioRef.current;
      if (audioEl) {
        ensureWebAudio();
        audioEl.src = payload.mediaUrl;
        audioEl.load();
        audioEl
          .play()
          .then(() => setIsPlaying(true))
          .catch(() => setIsPlaying(false));
      }
    },
    [ensureWebAudio]
  );

  // Sync audio element volume & mute
  useEffect(() => {
    const audioEl = audioRef.current;
    if (!audioEl) return;
    audioEl.volume = Math.max(0, Math.min(1, volume / 100));
    audioEl.muted = muted;
  }, [volume, muted]);

  // Persist user settings
  const updateSettings = useCallback((next: PlayerSettings) => {
    setSettings(next);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Startup CLI track & OS second-instance handler
  useEffect(() => {
    if (!window.classyAPI) return;
    window.classyAPI.getInitialTrack().then((initial) => {
      if (initial) applyLoadedTrack(initial);
    });
    const unsub = window.classyAPI.onExternalOpen((extTrack) => {
      applyLoadedTrack(extTrack);
    });
    return unsub;
  }, [applyLoadedTrack]);

  // High-frequency time sync while playing for silky lyric & drawing progression
  useEffect(() => {
    if (!isPlaying || isDraggingSeek) return;
    let raf = 0;
    const update = () => {
      if (audioRef.current) {
        setCurrentTime(audioRef.current.currentTime || 0);
      }
      raf = requestAnimationFrame(update);
    };
    raf = requestAnimationFrame(update);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, isDraggingSeek]);

  const handleOpenDialog = useCallback(async () => {
    if (!window.classyAPI) return;
    const loaded = await window.classyAPI.openFileDialog();
    if (loaded) applyLoadedTrack(loaded);
  }, [applyLoadedTrack]);

  const togglePlayPause = useCallback(() => {
    const audioEl = audioRef.current;
    if (!track || !audioEl) {
      handleOpenDialog();
      return;
    }
    ensureWebAudio();
    if (audioEl.paused) {
      audioEl
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => {});
    } else {
      audioEl.pause();
      setIsPlaying(false);
    }
  }, [track, ensureWebAudio, handleOpenDialog]);

  const pickShuffleIndex = (total: number, current: number): number => {
    if (total <= 1) return 0;
    const r = Math.floor(Math.random() * (total - 1));
    return r >= current ? r + 1 : r;
  };

  const playQueueIndex = useCallback(
    async (index: number) => {
      if (!window.classyAPI) return;
      const loaded = await window.classyAPI.openQueueIndex(index);
      if (loaded) applyLoadedTrack(loaded);
    },
    [applyLoadedTrack]
  );

  const handleNextTrack = useCallback(
    (userTriggered: boolean) => {
      const audioEl = audioRef.current;
      if (!track || !audioEl) return;
      const total = track.queue.length;

      if (total <= 1) {
        if (userTriggered || repeatMode !== 'none') {
          audioEl.currentTime = 0;
          setCurrentTime(0);
          audioEl.play().catch(() => {});
          setIsPlaying(true);
        } else {
          setIsPlaying(false);
        }
        return;
      }

      if (shuffle) {
        playQueueIndex(pickShuffleIndex(total, track.queueIndex));
        return;
      }

      if (track.queueIndex + 1 < total) {
        playQueueIndex(track.queueIndex + 1);
      } else if (userTriggered || repeatMode === 'all') {
        playQueueIndex(0);
      } else {
        setIsPlaying(false);
      }
    },
    [track, repeatMode, shuffle, playQueueIndex]
  );

  const handlePrevTrack = useCallback(() => {
    const audioEl = audioRef.current;
    if (!track || !audioEl) return;
    if (audioEl.currentTime > 3 || track.queue.length <= 1) {
      audioEl.currentTime = 0;
      setCurrentTime(0);
      audioEl.play().catch(() => {});
      setIsPlaying(true);
      return;
    }
    const total = track.queue.length;
    const prevIdx = shuffle
      ? pickShuffleIndex(total, track.queueIndex)
      : track.queueIndex === 0
      ? total - 1
      : track.queueIndex - 1;
    playQueueIndex(prevIdx);
  }, [track, shuffle, playQueueIndex]);

  const cycleRepeat = useCallback(() => {
    setRepeatMode((cur) =>
      cur === 'none' ? 'all' : cur === 'all' ? 'one' : 'none'
    );
  }, []);

  const commitSeekSeconds = useCallback(
    (targetSec: number) => {
      const audioEl = audioRef.current;
      if (!audioEl || !Number.isFinite(duration) || duration <= 0 || !Number.isFinite(targetSec))
        return;
      const clamped = Math.max(0, Math.min(duration - 0.05, targetSec));
      audioEl.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [duration]
  );

  // Keyboard shortcuts & wheel volume
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      switch (e.key) {
        case ' ':
          e.preventDefault();
          togglePlayPause();
          break;
        case 'o':
        case 'O':
          e.preventDefault();
          handleOpenDialog();
          break;
        case 's':
        case 'S':
          setShuffle((v) => !v);
          break;
        case 'r':
        case 'R':
          cycleRepeat();
          break;
        case 'n':
        case 'N':
        case 'PageDown':
          e.preventDefault();
          handleNextTrack(true);
          break;
        case 'p':
        case 'P':
        case 'PageUp':
          e.preventDefault();
          handlePrevTrack();
          break;
        case 'm':
        case 'M':
          setMuted((m) => !m);
          break;
        case 'ArrowRight':
          e.preventDefault();
          if (audioRef.current)
            commitSeekSeconds(audioRef.current.currentTime + 5);
          break;
        case 'ArrowLeft':
          e.preventDefault();
          if (audioRef.current)
            commitSeekSeconds(audioRef.current.currentTime - 5);
          break;
        case 'ArrowUp':
        case '+':
        case '=':
          e.preventDefault();
          setMuted(false);
          setVolume((v) => Math.min(100, v + 5));
          break;
        case 'ArrowDown':
        case '-':
          e.preventDefault();
          setMuted(false);
          setVolume((v) => Math.max(0, v - 5));
          break;
        case 'Escape':
          setShowSettings(false);
          setShowQueue(false);
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    togglePlayPause,
    handleOpenDialog,
    cycleRepeat,
    handleNextTrack,
    handlePrevTrack,
    commitSeekSeconds,
  ]);

  // 1:1 Direct-manipulation Pointer-Captured Scrubber
  const computeScrubberFraction = (clientX: number): number => {
    const el = scrubberRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(0.999, (clientX - rect.left) / Math.max(1, rect.width)));
  };

  const handleScrubberPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!track || duration <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const frac = computeScrubberFraction(e.clientX);
    setIsDraggingSeek(true);
    setDragSeekFraction(frac);
  };

  const handleScrubberPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSeek) return;
    setDragSeekFraction(computeScrubberFraction(e.clientX));
  };

  const handleScrubberPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSeek) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const frac = computeScrubberFraction(e.clientX);
    setIsDraggingSeek(false);
    commitSeekSeconds(frac * duration);
  };

  // 1:1 Pointer-Captured Volume Slider
  const updateVolFromPointer = (clientX: number) => {
    const el = volSliderRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = Math.round(
      Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width))) * 100
    );
    setMuted(false);
    setVolume(pct);
  };

  // Native File Drag & Drop
  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsFileDragOver(false);
    if (!window.classyAPI) return;
    const files = Array.from(e.dataTransfer.files);
    for (const f of files) {
      const fullPath = window.classyAPI.getPathForDroppedFile(f);
      if (fullPath) {
        const loaded = await window.classyAPI.openPath(fullPath, true);
        if (loaded) {
          applyLoadedTrack(loaded);
          break;
        }
      }
    }
  };

  const effectiveTime = isDraggingSeek ? dragSeekFraction * duration : currentTime;
  const progress = duration > 0 ? Math.max(0, Math.min(1, effectiveTime / duration)) : 0;
  const displayVol = muted ? 0 : volume;

  const statusText = track
    ? [
        track.format,
        track.queue.length > 1
          ? `Pista ${track.queueIndex + 1} de ${track.queue.length}`
          : null,
        shuffle ? 'Aleatorio' : null,
        repeatMode === 'all'
          ? 'Repetir carpeta'
          : repeatMode === 'one'
          ? 'Repetir canción'
          : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : 'Arrastra MP3, FLAC o WAV a la ventana o pulsa Abrir (O)';

  const swatchColors = [palette.c0, palette.c1, palette.c2, palette.c3];

  return (
    <div
      className="app-shell"
      style={
        {
          '--accent': palette.accentCss,
          '--accent-2': palette.accentSecondaryCss,
          '--accent-glow': palette.accentGlowCss,
          '--text-secondary': palette.textMutedCss,
        } as React.CSSProperties
      }
      onDragOver={(e) => {
        e.preventDefault();
        if (!isFileDragOver) setIsFileDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsFileDragOver(false);
      }}
      onDrop={handleDrop}
      onClick={() => {
        if (showSettings) setShowSettings(false);
        if (showQueue) setShowQueue(false);
      }}
    >
      <AmbientShader
        palette={palette}
        bassEnergyRef={bassEnergyRef}
        intensity={settings.ambientIntensity}
        isPlaying={isPlaying}
      />
      <div className="ambient-scrim" />

      <audio
        ref={audioRef}
        crossOrigin="anonymous"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          setDuration(Number.isFinite(d) && d > 0 ? d : 0);
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          if (repeatMode === 'one' && audioRef.current) {
            audioRef.current.currentTime = 0;
            setCurrentTime(0);
            audioRef.current.play().catch(() => {});
          } else {
            handleNextTrack(false);
          }
        }}
      />

      {/* Top Custom Glass Titlebar */}
      <header className="titlebar">
        <div className="titlebar-left no-drag">
          <div className="brand-lockup">
            <img src="./icon.ico" alt="" className="brand-icon" />
            <span className="brand-name">
              Classy<span className="brand-amp">&amp;</span>SassyM
            </span>
          </div>

          <button
            type="button"
            className="open-pill-btn"
            onClick={handleOpenDialog}
            title="Abrir canción (O)"
          >
            <FolderOpen size={15} strokeWidth={2} />
            <span>Abrir</span>
          </button>
        </div>

        <div
          className="titlebar-status-pill no-drag"
          onClick={handleOpenDialog}
          title="Abrir canción (O)"
        >
          <span className="status-dot" />
          <span className="status-text">{statusText}</span>
        </div>

        <div
          className="titlebar-right no-drag"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className={`icon-circle-btn ${showSettings ? 'is-active' : ''}`}
            onClick={() => {
              setShowQueue(false);
              setShowSettings((v) => !v);
            }}
            title="Configuración"
            aria-label="Configuración"
          >
            <Settings2 size={18} strokeWidth={1.8} />
          </button>

          <div className="window-controls">
            <button
              type="button"
              className="win-btn"
              onClick={() => window.classyAPI?.windowControl('minimize')}
              aria-label="Minimizar"
            >
              <Minus size={15} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              className="win-btn"
              onClick={() => window.classyAPI?.windowControl('maximize')}
              aria-label="Maximizar"
            >
              <Square size={12} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              className="win-btn win-btn-close"
              onClick={() => window.classyAPI?.windowControl('close')}
              aria-label="Cerrar"
            >
              <X size={16} strokeWidth={1.8} />
            </button>
          </div>
        </div>
      </header>

      {showSettings && (
        <div onClick={(e) => e.stopPropagation()}>
          <SettingsPopover settings={settings} onChange={updateSettings} />
        </div>
      )}

      {/* Main Split Workspace */}
      <main className="workspace-grid">
        {/* Left Column: Original Cover + Spinning Vinyl + Track Metadata */}
        <section className="glass-panel left-showcase-panel">
          <VinylArtwork
            coverDataUrl={track?.coverDataUrl ?? null}
            title={track?.title ?? 'Classy&SassyM'}
            isPlaying={isPlaying}
            showVinyl={settings.spinningVinyl}
            palette={palette}
            onOpenClick={handleOpenDialog}
          />

          <div className="track-meta-block">
            <h1 className="track-title-large">
              {track ? track.title : 'Selecciona una canción'}
            </h1>
            <p className="track-artist-line">
              {track ? track.artist : 'Reproductor de escritorio'}
            </p>
            {track?.album && <p className="track-album-line">{track.album}</p>}
          </div>

          <div className="left-footer-row">
            <div className="palette-swatches" aria-hidden="true">
              {swatchColors.map((c, idx) => (
                <span
                  key={idx}
                  className="swatch-dot"
                  style={{ backgroundColor: `rgb(${c.r}, ${c.g}, ${c.b})` }}
                />
              ))}
            </div>
            <span className="format-badge tabular-nums">
              {track ? track.format : 'READY'}
            </span>
          </div>
        </section>

        {/* Right Column: Faithful Cover Illustration + Synced Lyrics + Fluid Waveform */}
        <section className="glass-panel right-stage-panel">
          <div className="right-upper-split">
            <ProgressiveCoverCanvas
              coverDataUrl={track?.coverDataUrl ?? null}
              progress={progress}
              isPlaying={isPlaying}
              styleMode={settings.drawingStyle}
              showPercent={settings.showDrawingPercent}
              palette={palette}
            />

            <SyncedLyricsPanel
              lyrics={track?.lyrics ?? []}
              lyricsSynced={track?.lyricsSynced ?? false}
              lyricsSource={track?.lyricsSource ?? 'none'}
              currentTime={effectiveTime}
              hasTrack={Boolean(track)}
              fileName={track?.fileName ?? ''}
              palette={palette}
              onSeekToTime={commitSeekSeconds}
            />
          </div>

          <FluidWaveform
            analyserRef={analyserRef}
            bassEnergyRef={bassEnergyRef}
            isPlaying={isPlaying}
            palette={palette}
          />
        </section>
      </main>

      {/* Folder Queue Popover */}
      {showQueue && track && (
        <div
          className="popover-panel queue-popover"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="popover-header">
            <span>Cola de la carpeta</span>
            <span className="popover-count tabular-nums">
              {track.queue.length}{' '}
              {track.queue.length === 1 ? 'pista' : 'pistas'}
            </span>
          </div>
          <div className="queue-list">
            {track.queue.map((item, idx) => (
              <button
                key={item.filePath}
                type="button"
                className={`queue-item ${
                  idx === track.queueIndex ? 'is-current' : ''
                }`}
                onClick={() => {
                  playQueueIndex(idx);
                }}
              >
                <span className="queue-idx tabular-nums">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <span className="queue-title">{item.title}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Bottom Floating Glass Player Bar */}
      <footer
        className="player-bar"
        onWheel={(e) => {
          const delta = e.deltaY < 0 ? 5 : -5;
          setMuted(false);
          setVolume((v) => Math.max(0, Math.min(100, v + delta)));
        }}
      >
        <div className="bar-now-playing">
          <div className="mini-cover">
            {track?.coverDataUrl ? (
              <img src={track.coverDataUrl} alt="" draggable={false} />
            ) : (
              <Disc3 size={22} strokeWidth={1.6} color={palette.accentCss} />
            )}
          </div>
          <div className="mini-meta">
            <span className="mini-title">
              {track ? track.title : 'Classy&SassyM'}
            </span>
            <span className="mini-artist">
              {track ? track.artist : 'Sin pista activa'}
            </span>
          </div>
        </div>

        {/* Exact 5 Transport Controls: 1. Shuffle | 2. Prev | 3. Play/Pause | 4. Next | 5. Repeat */}
        <div className="bar-center-controls">
          <div className="transport-row">
            <button
              type="button"
              className={`transport-btn ${shuffle ? 'is-active' : ''}`}
              onClick={() => setShuffle((v) => !v)}
              title="Aleatorio (S)"
              aria-label="Aleatorio"
            >
              <Shuffle size={17} strokeWidth={1.9} />
            </button>

            <button
              type="button"
              className="transport-btn"
              onClick={handlePrevTrack}
              title="Anterior / Reiniciar (P)"
              aria-label="Canción anterior"
            >
              <SkipBack size={19} strokeWidth={1.9} />
            </button>

            <button
              type="button"
              className="play-main-btn"
              onClick={togglePlayPause}
              title={isPlaying ? 'Pausar (Espacio)' : 'Reproducir (Espacio)'}
              aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
            >
              {isPlaying ? (
                <Pause size={20} strokeWidth={2.2} fill="currentColor" />
              ) : (
                <Play
                  size={20}
                  strokeWidth={2.2}
                  fill="currentColor"
                  className="play-triangle-optical"
                />
              )}
            </button>

            <button
              type="button"
              className="transport-btn"
              onClick={() => handleNextTrack(true)}
              title="Siguiente canción (N)"
              aria-label="Siguiente canción"
            >
              <SkipForward size={19} strokeWidth={1.9} />
            </button>

            <button
              type="button"
              className={`transport-btn ${
                repeatMode !== 'none' ? 'is-active' : ''
              }`}
              onClick={cycleRepeat}
              title={
                repeatMode === 'none'
                  ? 'Repetir: desactivado (R)'
                  : repeatMode === 'all'
                  ? 'Repetir: toda la carpeta (R)'
                  : 'Repetir: canción actual (R)'
              }
              aria-label="Modo de repetición"
            >
              {repeatMode === 'one' ? (
                <Repeat1 size={18} strokeWidth={1.9} />
              ) : (
                <Repeat size={18} strokeWidth={1.9} />
              )}
            </button>
          </div>

          <div className="scrubber-row">
            <span className="time-readout align-right tabular-nums">
              {formatDuration(effectiveTime)}
            </span>

            <div
              ref={scrubberRef}
              className={`scrubber-hit-area ${
                isDraggingSeek ? 'is-dragging' : ''
              }`}
              onPointerDown={handleScrubberPointerDown}
              onPointerMove={handleScrubberPointerMove}
              onPointerUp={handleScrubberPointerUp}
              onPointerCancel={handleScrubberPointerUp}
            >
              <div className="scrubber-track">
                <div
                  className="scrubber-fill"
                  style={{ width: `${(progress * 100).toFixed(2)}%` }}
                >
                  <span className="scrubber-thumb" />
                </div>
              </div>
            </div>

            <span className="time-readout tabular-nums">
              {formatDuration(duration)}
            </span>
          </div>
        </div>

        <div
          className="bar-right-controls"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className={`icon-circle-btn ${displayVol === 0 ? 'is-active' : ''}`}
            onClick={() => setMuted((m) => !m)}
            title="Silenciar (M)"
            aria-label="Silenciar"
          >
            {displayVol === 0 ? (
              <VolumeX size={18} strokeWidth={1.8} />
            ) : displayVol < 50 ? (
              <Volume1 size={18} strokeWidth={1.8} />
            ) : (
              <Volume2 size={18} strokeWidth={1.8} />
            )}
          </button>

          <button
            type="button"
            className="vol-step-btn"
            onClick={() => {
              setMuted(false);
              setVolume((v) => Math.max(0, v - 5));
            }}
            aria-label="Bajar volumen"
          >
            −
          </button>

          <div
            ref={volSliderRef}
            className="vol-slider-hit"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              updateVolFromPointer(e.clientX);
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                updateVolFromPointer(e.clientX);
              }
            }}
            onPointerUp={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            }}
          >
            <div className="scrubber-track">
              <div
                className="scrubber-fill"
                style={{ width: `${displayVol}%` }}
              >
                <span className="scrubber-thumb" />
              </div>
            </div>
          </div>

          <button
            type="button"
            className="vol-step-btn"
            onClick={() => {
              setMuted(false);
              setVolume((v) => Math.min(100, v + 5));
            }}
            aria-label="Subir volumen"
          >
            +
          </button>

          <span className="vol-readout tabular-nums">{displayVol}%</span>

          <button
            type="button"
            className={`icon-circle-btn ${showQueue ? 'is-active' : ''}`}
            onClick={() => {
              setShowSettings(false);
              setShowQueue((v) => !v);
            }}
            disabled={!track}
            title="Cola de la carpeta"
            aria-label="Cola de reproducción"
          >
            <ListMusic size={18} strokeWidth={1.8} />
          </button>
        </div>
      </footer>

      {isFileDragOver && (
        <div className="drop-overlay">
          <Upload size={36} strokeWidth={1.8} />
          <span>Suelta tu canción para reproducir</span>
        </div>
      )}
    </div>
  );
};
