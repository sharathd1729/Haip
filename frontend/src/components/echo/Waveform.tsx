"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play } from "@/lib/icons";
import { downsamplePeaks, formatDuration } from "@/lib/echo";
import { cn } from "@/lib/utils";

export interface WaveformMarker {
  at: number;
  ok: boolean;
  label: string;
}

export interface WaveformSegment {
  speaker: "echo" | "guest";
  start: number;
  end: number;
}

export function Waveform({
  peaks,
  src,
  durationSeconds = 0,
  markers = [],
  segments = [],
  currentTimeOverride,
  onTimeChange,
  seekRequest,
  label = "Audio waveform",
  className,
}: {
  peaks: number[];
  src: string | null;
  durationSeconds?: number;
  markers?: WaveformMarker[];
  segments?: WaveformSegment[];
  currentTimeOverride?: number;
  onTimeChange?: (t: number) => void;
  seekRequest?: { time: number; nonce: number } | null;
  label?: string;
  className?: string;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [internalTime, setInternalTime] = useState(0);
  const [duration, setDuration] = useState(durationSeconds);
  const [width, setWidth] = useState(320);

  const currentTime = currentTimeOverride ?? internalTime;
  const effectiveDuration = duration || durationSeconds || 0;
  const bars = useMemo(() => downsamplePeaks(peaks.length ? peaks : [0.2, 0.35, 0.25, 0.4, 0.3, 0.22], 120), [peaks]);

  const setTime = useCallback(
    (next: number) => {
      const clamped = Math.max(0, Math.min(effectiveDuration || next || 0, next));
      if (audioRef.current && src) {
        try {
          audioRef.current.currentTime = clamped;
        } catch {
          // media not loaded yet
        }
      }
      setInternalTime(clamped);
      onTimeChange?.(clamped);
    },
    [effectiveDuration, onTimeChange, src],
  );

  useEffect(() => {
    setDuration(durationSeconds || 0);
  }, [durationSeconds]);

  useEffect(() => {
    if (!seekRequest) return;
    setTime(seekRequest.time);
  }, [seekRequest, setTime]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(entries => {
      const w = entries[0]?.contentRect?.width;
      if (w && w > 0) setWidth(Math.floor(w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Only run requestAnimationFrame while actively playing.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      if (audioRef.current) {
        const t = audioRef.current.currentTime;
        setInternalTime(t);
        onTimeChange?.(t);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, onTimeChange]);

  // Draw DPR-aware canvas bars from server-supplied peaks.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const height = segments.length ? 64 : 52;
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const styles = getComputedStyle(canvas);
    const playedColor = styles.getPropertyValue("--primary").trim() || "#1f5a4a";
    const mutedColor = styles.getPropertyValue("--haip-border-strong").trim() || "#cbd5d0";
    const dangerColor = styles.getPropertyValue("--haip-status-danger-fg").trim() || "#b4533c";
    const echoBand = styles.getPropertyValue("--haip-primary-tint").trim() || "#d8ebe4";
    const guestBand = styles.getPropertyValue("--haip-status-neutral-bg").trim() || "#e9ecea";

    const barAreaH = segments.length ? height - 10 : height;
    const progress = effectiveDuration > 0 ? Math.max(0, Math.min(1, currentTime / effectiveDuration)) : 0;
    const slot = width / bars.length;
    const barW = Math.max(1.5, slot * 0.62);

    bars.forEach((v, i) => {
      const h = Math.max(3, v * (barAreaH - 6));
      const x = i * slot;
      const y = (barAreaH - h) / 2;
      const frac = i / bars.length;
      ctx.fillStyle = frac <= progress ? playedColor : mutedColor;
      ctx.fillRect(x, y, barW, h);
    });

    if (segments.length && effectiveDuration > 0) {
      const bandY = barAreaH + 3;
      segments.forEach(seg => {
        const x0 = Math.max(0, (seg.start / effectiveDuration) * width);
        const x1 = Math.min(width, Math.max(x0 + 3, (seg.end / effectiveDuration) * width));
        ctx.fillStyle = seg.speaker === "echo" ? echoBand : guestBand;
        ctx.fillRect(x0, bandY, x1 - x0, 5);
      });
    }

    if (markers.length && effectiveDuration > 0) {
      markers.forEach(m => {
        const x = Math.max(2, Math.min(width - 2, (m.at / effectiveDuration) * width));
        ctx.fillStyle = m.ok ? playedColor : dangerColor;
        ctx.fillRect(x - 1, 0, 2, barAreaH);
      });
    }
  }, [bars, currentTime, effectiveDuration, markers, segments, width]);

  const togglePlay = async () => {
    if (!audioRef.current || !src) return;
    if (playing) {
      audioRef.current.pause();
      setPlaying(false);
    } else {
      try {
        await audioRef.current.play();
        setPlaying(true);
      } catch {
        setPlaying(false);
      }
    }
  };

  const seekFromPointer = (clientX: number, rect: DOMRect) => {
    if (!effectiveDuration || rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    setTime(ratio * effectiveDuration);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === " " || e.key === "Spacebar") {
      e.preventDefault();
      void togglePlay();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setTime(currentTime + 2);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      setTime(currentTime - 2);
    }
  };

  return (
    <div className={cn("flex items-center gap-3", className)}>
      <button
        type="button"
        onClick={() => void togglePlay()}
        disabled={!src}
        aria-label={playing ? "Pause audio" : "Play audio"}
        className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-transform active:scale-[0.98] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      >
        {playing ? <Pause size={18} /> : <Play size={18} />}
      </button>

      <div ref={wrapRef} className="min-w-0 flex-1">
        <div
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={Math.round(effectiveDuration)}
          aria-valuenow={Math.round(currentTime)}
          aria-valuetext={`${formatDuration(currentTime)} of ${formatDuration(effectiveDuration)}`}
          onKeyDown={onKeyDown}
          onPointerDown={e => {
            const rect = e.currentTarget.getBoundingClientRect();
            e.currentTarget.setPointerCapture?.(e.pointerId);
            seekFromPointer(e.clientX, rect);
          }}
          onPointerMove={e => {
            if (e.buttons !== 1) return;
            seekFromPointer(e.clientX, e.currentTarget.getBoundingClientRect());
          }}
          className="cursor-pointer rounded-lg py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <canvas ref={canvasRef} className="block w-full" />
        </div>
        <div className="mt-1 flex items-center justify-between text-[12px] tabular-nums text-[var(--haip-fg-subtle)]">
          <span>{formatDuration(currentTime)} / {formatDuration(effectiveDuration)}</span>
          {markers.length > 0 && <span>{markers.length} tool event{markers.length === 1 ? "" : "s"}</span>}
        </div>
      </div>

      {src && (
        <audio
          ref={audioRef}
          src={src}
          preload="metadata"
          onLoadedMetadata={e => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onEnded={() => setPlaying(false)}
          onPause={() => setPlaying(false)}
          onPlay={() => setPlaying(true)}
          className="hidden"
        />
      )}
    </div>
  );
}
