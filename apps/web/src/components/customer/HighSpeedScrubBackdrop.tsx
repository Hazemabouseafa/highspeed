'use client';

import { Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

const TIMELINE_DURATION = 10;
const SCRUB_SENSITIVITY = 0.8;

interface StreakTrack {
  yRatio: number;
  speedFactor: number;
  lengthFactor: number;
  thickness: number;
  color: string;
  alpha: number;
  phaseOffset: number;
}

const EXPRESS_STREAKS: readonly StreakTrack[] = [
  { yRatio: 0.24, speedFactor: 1.0, lengthFactor: 0.32, thickness: 2.2, color: '#38BDF8', alpha: 0.55, phaseOffset: 0.08 },
  { yRatio: 0.33, speedFactor: 1.4, lengthFactor: 0.24, thickness: 1.4, color: '#F97316', alpha: 0.65, phaseOffset: 0.34 },
  { yRatio: 0.42, speedFactor: 0.85, lengthFactor: 0.4, thickness: 2.6, color: '#1653A8', alpha: 0.72, phaseOffset: 0.52 },
  { yRatio: 0.51, speedFactor: 1.75, lengthFactor: 0.22, thickness: 1.6, color: '#EA580C', alpha: 0.82, phaseOffset: 0.19 },
  { yRatio: 0.61, speedFactor: 1.2, lengthFactor: 0.36, thickness: 2.0, color: '#38BDF8', alpha: 0.52, phaseOffset: 0.71 },
  { yRatio: 0.72, speedFactor: 1.6, lengthFactor: 0.28, thickness: 1.8, color: '#FB923C', alpha: 0.64, phaseOffset: 0.43 },
  { yRatio: 0.81, speedFactor: 0.95, lengthFactor: 0.44, thickness: 2.4, color: '#2B7FD8', alpha: 0.58, phaseOffset: 0.88 },
];

function clampTime(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(TIMELINE_DURATION, value));
}

function drawTransitBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeSec: number,
): void {
  ctx.clearRect(0, 0, width, height);

  // Midnight Shield Navy canvas matching High Speed logo ink & depth
  const baseGrad = ctx.createLinearGradient(0, 0, width, height);
  baseGrad.addColorStop(0, '#060E1B');
  baseGrad.addColorStop(0.55, '#0B1F3A');
  baseGrad.addColorStop(1, '#071426');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, width, height);

  const progress = timeSec / TIMELINE_DURATION;
  const focalX = width * (0.28 + Math.sin(progress * Math.PI * 2) * 0.08);
  const focalY = height * 0.46;

  // Express Cobalt atmospheric glow (aligned with High Speed Bullet Cyan/Cobalt)
  const blueGlow = ctx.createRadialGradient(
    focalX,
    focalY,
    0,
    focalX,
    focalY,
    Math.max(width, height) * 0.58,
  );
  blueGlow.addColorStop(0, 'rgba(22, 83, 168, 0.46)');
  blueGlow.addColorStop(0.45, 'rgba(56, 189, 248, 0.14)');
  blueGlow.addColorStop(1, 'rgba(6, 14, 27, 0)');
  ctx.fillStyle = blueGlow;
  ctx.fillRect(0, 0, width, height);

  // Signal Flame Orange speed wake (echoing the logo's speed streaks)
  const orangeFocalX = width * (0.18 + Math.cos(progress * Math.PI * 2) * 0.09);
  const orangeFocalY = height * 0.62;
  const orangeGlow = ctx.createRadialGradient(
    orangeFocalX,
    orangeFocalY,
    0,
    orangeFocalX,
    orangeFocalY,
    Math.max(width, height) * 0.42,
  );
  orangeGlow.addColorStop(0, 'rgba(234, 88, 12, 0.24)');
  orangeGlow.addColorStop(0.5, 'rgba(249, 115, 22, 0.09)');
  orangeGlow.addColorStop(1, 'rgba(6, 14, 27, 0)');
  ctx.fillStyle = orangeGlow;
  ctx.fillRect(0, 0, width, height);

  // Perspective corridor tracks scrubbing horizontally with cursor motion
  ctx.save();
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.08)';
  ctx.lineWidth = 1;
  const horizonY = height * 0.56;
  const laneCount = 7;
  for (let i = 0; i < laneCount; i += 1) {
    const t = i / (laneCount - 1);
    const yStart = height * (0.18 + t * 0.72);
    const yEnd = horizonY + (yStart - horizonY) * 0.22;
    ctx.beginPath();
    ctx.moveTo(width, yStart);
    ctx.bezierCurveTo(width * 0.64, yStart, width * 0.36, yEnd, 0, yEnd);
    ctx.stroke();
  }
  ctx.restore();

  // Scrubbed high-speed streaks (Cobalt + Flame Orange light trails)
  for (const streak of EXPRESS_STREAKS) {
    const travel = (progress * streak.speedFactor + streak.phaseOffset) % 1;
    const bandLen = width * streak.lengthFactor;
    const headX = width + bandLen - travel * (width + bandLen * 2);
    const y = height * streak.yRatio;

    const grad = ctx.createLinearGradient(headX - bandLen, y, headX, y);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.55, streak.color);
    grad.addColorStop(1, '#F8FAFC');

    ctx.save();
    ctx.globalAlpha = streak.alpha;
    ctx.strokeStyle = grad;
    ctx.lineWidth = streak.thickness;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(headX - bandLen, y);
    ctx.lineTo(headX, y);
    ctx.stroke();

    // Glowing transit node dot at leading edge
    ctx.fillStyle = streak.color;
    ctx.beginPath();
    ctx.arc(headX, y, streak.thickness * 1.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/**
 * Full-bleed mouse-scrubbed High Speed atmospheric canvas inspired by horizontal cursor scrubbing,
 * built in High Speed logo colors (#060E1B, #1653A8, #38BDF8, #EA580C, #F97316).
 * Pauses off-screen via IntersectionObserver + contentvisibilityautostatechange and respects reduced motion.
 */
export function HighSpeedScrubBackdrop() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetTimeRef = useRef<number>(2.4);
  const currentTimeRef = useRef<number>(2.4);
  const seekingRef = useRef<boolean>(false);
  const prevXRef = useRef<number | null>(null);
  const isVisibleRef = useRef<boolean>(true);
  const isPausedRef = useRef<boolean>(false);

  const [scrubTimeDisplay, setScrubTimeDisplay] = useState<string>('2.40');
  const [userPaused, setUserPaused] = useState<boolean>(false);

  useEffect(() => {
    isPausedRef.current = userPaused;
  }, [userPaused]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rafId: number | null = null;
    let lastTs = performance.now();

    const syncCanvasSizeAndDraw = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(rect.width, 320);
      const height = Math.max(rect.height, 480);
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      // jsdom does not implement 2D canvas without native canvas bindings; skip silently in test DOM
      if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
        return;
      }
      const ctx = canvas.getContext?.('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawTransitBackdrop(ctx, width, height, currentTimeRef.current);
      }
    };

    const scheduleSeekStep = () => {
      if (seekingRef.current || prefersReducedMotion || !isVisibleRef.current) return;
      seekingRef.current = true;
      rafId = window.requestAnimationFrame((now) => {
        seekingRef.current = false;
        const dt = Math.min((now - lastTs) / 1000, 0.05);
        lastTs = now;

        if (!isPausedRef.current) {
          // Gentle ambient drift unless paused
          targetTimeRef.current = clampTime(
            targetTimeRef.current + dt * 0.28 >= TIMELINE_DURATION
              ? 0
              : targetTimeRef.current + dt * 0.28,
          );
        }

        const diff = targetTimeRef.current - currentTimeRef.current;
        if (Math.abs(diff) > 0.002) {
          currentTimeRef.current = clampTime(currentTimeRef.current + diff * 0.24);
          setScrubTimeDisplay(currentTimeRef.current.toFixed(2));
        }

        syncCanvasSizeAndDraw();

        if (!isPausedRef.current || Math.abs(targetTimeRef.current - currentTimeRef.current) > 0.01) {
          scheduleSeekStep();
        }
      });
    };

    const applyHorizontalDelta = (clientX: number) => {
      if (prefersReducedMotion || isPausedRef.current) return;
      if (prevXRef.current === null) {
        prevXRef.current = clientX;
        return;
      }
      const delta = clientX - prevXRef.current;
      prevXRef.current = clientX;
      const viewportWidth = Math.max(window.innerWidth || 1, 320);
      const offset = (delta / viewportWidth) * SCRUB_SENSITIVITY * TIMELINE_DURATION;
      const nextTarget = clampTime(targetTimeRef.current + offset);
      targetTimeRef.current = nextTarget;
      // Update immediately when pointer scrubs so deterministic UI/test reads stay snappy
      currentTimeRef.current = nextTarget;
      setScrubTimeDisplay(nextTarget.toFixed(2));
      syncCanvasSizeAndDraw();
      scheduleSeekStep();
    };

    const handleMouseMove = (event: MouseEvent) => {
      applyHorizontalDelta(event.clientX);
    };

    const handleTouchMove = (event: TouchEvent) => {
      const firstTouch = event.touches[0];
      if (firstTouch) {
        applyHorizontalDelta(firstTouch.clientX);
      }
    };

    const handleResize = () => {
      syncCanvasSizeAndDraw();
    };

    const handleContentVisibility = (event: Event) => {
      const skipped = Boolean((event as Event & { skipped?: boolean }).skipped);
      isVisibleRef.current = !skipped;
      if (!skipped) {
        lastTs = performance.now();
        scheduleSeekStep();
      }
    };

    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          isVisibleRef.current = entry.isIntersecting;
          if (entry.isIntersecting) {
            lastTs = performance.now();
            scheduleSeekStep();
          }
        },
        { threshold: 0.05 },
      );
      io.observe(container);
    }

    syncCanvasSizeAndDraw();
    if (!prefersReducedMotion && !userPaused) {
      scheduleSeekStep();
    }

    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: true });
    window.addEventListener('resize', handleResize);
    container.addEventListener('contentvisibilityautostatechange', handleContentVisibility);

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      seekingRef.current = false;
      io?.disconnect();
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('resize', handleResize);
      container.removeEventListener('contentvisibilityautostatechange', handleContentVisibility);
    };
  }, [userPaused]);

  return (
    <div
      ref={containerRef}
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden bg-[#060E1B]"
    >
      <canvas
        ref={canvasRef}
        data-testid="hero-scrub-canvas"
        data-scrub-time={scrubTimeDisplay}
        data-scrub-paused={userPaused ? 'true' : 'false'}
        aria-hidden="true"
        className="block h-full w-full"
      />
      {/* Directional high-contrast scrim ensuring crisp WCAG text legibility */}
      <div
        aria-hidden="true"
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 22% 52%, rgba(22, 83, 168, 0.22) 0%, rgba(6, 14, 27, 0.62) 55%, rgba(5, 11, 22, 0.88) 100%)',
        }}
      />
      {/* Accessible motion pause/resume button (WCAG 2.2.2) */}
      <div className="pointer-events-auto absolute bottom-4 end-4 z-20 sm:bottom-6 sm:end-8">
        <button
          type="button"
          onClick={() => setUserPaused((prev) => !prev)}
          aria-label={userPaused ? 'تشغيل حركة الخلفية' : 'إيقاف حركة الخلفية'}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-full border border-white/25 bg-[#060E1B]/75 px-3 text-xs font-medium text-white/85 backdrop-blur-sm transition-colors duration-fast ease-standard hover:border-white/50 hover:text-white"
        >
          {userPaused ? (
            <Play size={15} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Pause size={15} strokeWidth={1.75} aria-hidden="true" />
          )}
          <span className="hidden sm:inline">
            {userPaused ? 'تشغيل الخلفية' : 'إيقاف الخلفية'}
          </span>
        </button>
      </div>
    </div>
  );
}
