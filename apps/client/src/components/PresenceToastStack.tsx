import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { nativeBridge } from "../services/nativeBridge";
import type {
  PresenceToastPayload,
  PresenceToastTone,
} from "../services/nativeBridge";
import { LedPip } from "./hardware/LedPip";
import type { LedState } from "./hardware/LedPip";

export type { PresenceToastTone };

export type PresenceToastItem = PresenceToastPayload;

const TOAST_OVERLAY_TTL_MS = 5200;
const MAX_VISIBLE_TOASTS = 4;

interface PresenceToastStackProps {
  toasts: readonly PresenceToastItem[];
  onDismiss?: (id: string) => void;
  standalone?: boolean;
}

function ledStateForTone(tone: PresenceToastTone | undefined): LedState {
  switch (tone) {
    case "offline":
      return "red";
    case "nudge":
    case "call":
      return "amber";
    case "ack":
    case "online":
    default:
      return "green";
  }
}

function SignalIcon({ call }: { call: boolean }) {
  if (call) {
    return (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
        <circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none" />
        <path d="M5 5a4.2 4.2 0 0 0 0 6" />
        <path d="M11 5a4.2 4.2 0 0 1 0 6" />
        <path d="M2.8 2.8a7.4 7.4 0 0 0 0 10.4" />
        <path d="M13.2 2.8a7.4 7.4 0 0 1 0 10.4" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1.8 8.4h2.4l1.2-3 2 6 1.8-7 1.6 5 1-1h2.4" />
    </svg>
  );
}

function SignalToast({
  toast,
}: {
  toast: PresenceToastItem;
}) {
  const isCall = toast.tone === "call";
  const variant = toast.variant ?? 1;
  const variantClass = isCall
    ? ` hw-signal-toast--v${variant}`
    : " hw-signal-toast--ack";
  const ttlMs = toast.ttlMs ?? (isCall ? 3800 : 2600);
  return (
    <div
      className={`hw-presence-toast hw-signal-toast${variantClass}${
        toast.direction === "out" ? " is-out" : ""
      }`}
      style={{ "--signal-ttl": `${ttlMs}ms` } as CSSProperties}
      role="status"
    >
      <div className="hw-signal-toast-frame">
        <div className="hw-signal-toast-icon">
          <SignalIcon call={isCall} />
        </div>
        <div className="hw-signal-toast-content">
          <div className="hw-signal-toast-top">
            <span className="hw-signal-toast-kind">
              {isCall ? `CALL ${variant}` : "ACK"}
            </span>
            <span className="hw-signal-toast-dir">
              {toast.direction === "out" ? "TX" : "RX"}
            </span>
          </div>
          <div className="hw-signal-toast-who">
            <LedPip
              state={isCall ? "amber" : "green"}
              pulse={isCall}
              label={isCall ? "Sygnał CALL" : "Sygnał ACK"}
            />
            <strong>{toast.username}</strong>
          </div>
          <p className="hw-signal-toast-sub">{toast.subtitle}</p>
        </div>
      </div>
      <span className="hw-signal-toast-life" aria-hidden="true" />
    </div>
  );
}

export function PresenceToastStack({
                                     toasts,
                                     onDismiss,
                                     standalone = false,
                                   }: PresenceToastStackProps) {
  if (toasts.length === 0) {
    return null;
  }

  return (
    <aside
      className={`hw-toast-stack${standalone ? " standalone" : ""}`}
      aria-live="polite"
      aria-label="Powiadomienia i sygnały radia"
    >
      {toasts.map((toast) => {
        if (toast.tone === "ack" || toast.tone === "call") {
          return <SignalToast key={toast.id} toast={toast} />;
        }
        return (
        <div key={toast.id} className="hw-presence-toast" role="status">
          <div className="hw-presence-toast-cavity">
            <div style={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", gap: 3 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <LedPip state={ledStateForTone(toast.tone)} />
                <strong
                  style={{
                    fontSize: 11.5,
                    color: "#f5a623",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {toast.username}
                </strong>
              </div>
              <p
                style={{
                  margin: 0,
                  fontSize: 10.5,
                  color: "#c8d0d8",
                  lineHeight: 1.35,
                  overflowWrap: "anywhere",
                }}
              >
                {toast.subtitle}
              </p>
            </div>
            {!standalone && onDismiss && (
              <button
                type="button"
                className="hw-presence-toast-close"
                aria-label="Zamknij powiadomienie"
                onClick={() => onDismiss(toast.id)}
              >
                ×
              </button>
            )}
          </div>
        </div>
        );
      })}
    </aside>
  );
}

/**
 * Dedicated transparent click-through top-right presence toast overlay window
 * (`?window=toast-overlay`).
 */
export function PresenceToastOverlayWindow() {
  const [toasts, setToasts] = useState<PresenceToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());
  const toastIdsRef = useRef<string[]>([]);

  useEffect(() => {
    let disposed = false;

    const clearAllTimers = () => {
      for (const timerId of timersRef.current.values()) {
        window.clearTimeout(timerId);
      }
      timersRef.current.clear();
      toastIdsRef.current = [];
    };

    const handleIncomingToast = (toast: PresenceToastItem) => {
      if (disposed) {
        return;
      }
      const prevIds = toastIdsRef.current;
      const nextIds = prevIds.includes(toast.id)
        ? prevIds.slice(-MAX_VISIBLE_TOASTS)
        : [...prevIds, toast.id].slice(-MAX_VISIBLE_TOASTS);
      toastIdsRef.current = nextIds;

      const activeIdSet = new Set(nextIds);
      for (const [id, timerId] of timersRef.current.entries()) {
        if (!activeIdSet.has(id)) {
          window.clearTimeout(timerId);
          timersRef.current.delete(id);
        }
      }

      setToasts((prev) => {
        if (prev.some((item) => item.id === toast.id)) {
          return prev.slice(-MAX_VISIBLE_TOASTS);
        }
        return [...prev, toast].slice(-MAX_VISIBLE_TOASTS);
      });

      const existingTimer = timersRef.current.get(toast.id);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
      }

      const ttlMs =
        typeof toast.ttlMs === "number" && toast.ttlMs > 0
          ? toast.ttlMs
          : TOAST_OVERLAY_TTL_MS;
      const timerId = window.setTimeout(() => {
        timersRef.current.delete(toast.id);
        toastIdsRef.current = toastIdsRef.current.filter((id) => id !== toast.id);
        setToasts((prev) => prev.filter((item) => item.id !== toast.id));
        if (timersRef.current.size === 0) {
          void nativeBridge.hidePresenceToastOverlay();
        }
      }, ttlMs);

      timersRef.current.set(toast.id, timerId);
    };

    const hydrateInitialToasts = () => {
      void nativeBridge
        .getToastOverlayItems()
        .then((initial) => {
          if (disposed) {
            return;
          }
          for (const item of initial) {
            handleIncomingToast(item);
          }
        })
        .catch((err) => {
          console.error("[toast-overlay] Failed to hydrate initial toasts:", err);
        });
    };

    hydrateInitialToasts();
    const unsubPush = nativeBridge.onPresenceToast(
      handleIncomingToast,
      hydrateInitialToasts,
    );

    const unsubClear = nativeBridge.onPresenceToastClear(() => {
      clearAllTimers();
      setToasts([]);
    });

    return () => {
      disposed = true;
      unsubPush();
      unsubClear();
      clearAllTimers();
    };
  }, []);

  if (toasts.length === 0) {
    return null;
  }

  return <PresenceToastStack toasts={toasts} standalone />;
}
