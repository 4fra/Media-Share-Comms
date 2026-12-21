import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import subscribeSheetUrl from "../assets/sounds/subscribe-sheet.webp";

export interface SubscribeEffectOverlayProps {
  onDone: () => void;
}

const FRAME_W = 480;
const FRAME_H = 270;
const SHEET_COLS = 10;
const FRAME_COUNT = 98;
const EFFECT_DURATION_MS = 4950;

export function SubscribeEffectOverlay({ onDone }: SubscribeEffectOverlayProps) {
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let rafId: number | null = null;
    let cancelled = false;
    let done = false;
    let started = false;
    const startedAt = performance.now();

    const finish = () => {
      if (done) {
        return;
      }
      done = true;
      onDoneRef.current();
    };

    const sheet = new Image();
    sheet.decoding = "async";

    const drawFrame = (elapsedMs: number) => {
      if (done || cancelled) {
        return;
      }
      const ratio = Math.max(0, Math.min(1, elapsedMs / EFFECT_DURATION_MS));
      const frameIndex = Math.min(
        FRAME_COUNT - 1,
        Math.floor(ratio * FRAME_COUNT),
      );
      const sx = (frameIndex % SHEET_COLS) * FRAME_W;
      const sy = Math.floor(frameIndex / SHEET_COLS) * FRAME_H;

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (canvas && ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        if (sheet.naturalWidth > 0) {
          try {
            ctx.drawImage(
              sheet,
              sx,
              sy,
              FRAME_W,
              FRAME_H,
              0,
              0,
              FRAME_W,
              FRAME_H,
            );
          } catch {
            // Ignore transient decode errors; animation still advances.
          }
        }
      }

      if (elapsedMs >= EFFECT_DURATION_MS) {
        finish();
        return;
      }
      rafId = window.requestAnimationFrame(loop);
    };

    const loop = (now: number) => {
      drawFrame(now - startedAt);
    };

    const startAnimation = () => {
      if (cancelled || done || started) {
        return;
      }
      started = true;
      rafId = window.requestAnimationFrame(loop);
    };

    sheet.onload = startAnimation;
    sheet.onerror = () => {
      window.setTimeout(finish, EFFECT_DURATION_MS);
    };
    sheet.src = subscribeSheetUrl;
    if (sheet.complete && sheet.naturalWidth > 0) {
      startAnimation();
    }

    const safetyTimer = window.setTimeout(finish, EFFECT_DURATION_MS + 250);

    return () => {
      cancelled = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.clearTimeout(safetyTimer);
    };
  }, []);

  const overlay = (
    <div className="hw-subscribe-fx" aria-hidden="true">
      <canvas
        ref={canvasRef}
        width={FRAME_W}
        height={FRAME_H}
        className="hw-subscribe-canvas"
      />
    </div>
  );

  if (typeof document === "undefined") {
    return overlay;
  }
  return createPortal(overlay, document.body);
}
