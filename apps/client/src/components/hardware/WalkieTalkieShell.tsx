import { useRef,  } from "react";
import type { ReactNode } from "react";
import type { ActivePresenceStatus } from "@media-share/shared";
import { retroSounds } from "../../services/retroSounds";
import type { WsConnectionStatus } from "../../services/wsClient";
import { LedPip } from "./LedPip";
import { TactileKey } from "./TactileKey";

export interface WalkieTalkieShellProps {
  wsStatus: WsConnectionStatus;
  clockRttMs: number;
  isPlaying: boolean;
  isAdmin: boolean;
  hasActiveRoom: boolean;
  nudgeCooldownSec: number;
  nudgeBusy: boolean;
  volume: number;
  muted: boolean;
  sfxVolume: number;
  presence: ActivePresenceStatus;
  onSendNudge: () => void;
  onOpenSettings: () => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onSfxVolumeChange: (sfxVolume: number) => void;
  onTogglePresence: () => void;
  onKnobOsd?: (text: string) => void;
  modalOverlay?: ReactNode;
  children: ReactNode;
}

function isTauriEnvironment(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function handleWindowMinimize(): Promise<void> {
  if (!isTauriEnvironment()) {
    return;
  }
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().minimize();
  } catch {
    // Gracefully no-op outside Tauri or if window action is unavailable.
  }
}

async function handleWindowClose(): Promise<void> {
  if (!isTauriEnvironment()) {
    return;
  }
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().close();
  } catch {
    // Gracefully no-op outside Tauri or if window action is unavailable.
  }
}

interface RotaryKnobProps {
  label: string;
  value: number; // 0..1
  muted?: boolean;
  tooltip: string;
  onChange: (nextValue: number) => void;
  onDoubleClick: () => void;
}

function RotaryKnob({
  label,
  value,
  muted = false,
  tooltip,
  onChange,
  onDoubleClick,
}: RotaryKnobProps) {
  const dragRef = useRef<{ startX: number; startVal: number; lastVal: number } | null>(
    null,
  );
  const effectiveValue = muted ? 0 : Math.max(0, Math.min(1, value));
  const isOff = muted || effectiveValue <= 0.001;
  const indicatorLeftPct = 10 + effectiveValue * 80;

  return (
    <button
      type="button"
      className="hw-wt-rotary-knob"
      aria-label={label}
      title={tooltip}
      onWheel={(e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.05 : -0.05;
        const next = Math.max(
          0,
          Math.min(1, Math.round((effectiveValue + delta) * 20) / 20),
        );
        if (next === effectiveValue) {
          return;
        }
        if ((effectiveValue <= 0.001) !== (next <= 0.001)) {
          retroSounds.playDetentClick();
        }
        onChange(next);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) {
          return;
        }
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = {
          startX: e.clientX,
          startVal: effectiveValue,
          lastVal: effectiveValue,
        };
      }}
      onPointerMove={(e) => {
        if (!dragRef.current) {
          return;
        }
        const dx = e.clientX - dragRef.current.startX;
        const next = Math.max(
          0,
          Math.min(1, Math.round((dragRef.current.startVal + dx / 100) * 100) / 100),
        );
        if (next === dragRef.current.lastVal) {
          return;
        }
        const wasOff = dragRef.current.lastVal <= 0.001;
        const willBeOff = next <= 0.001;
        dragRef.current.lastVal = next;
        if (wasOff !== willBeOff) {
          retroSounds.playDetentClick();
        }
        onChange(next);
      }}
      onPointerUp={(e) => {
        if (dragRef.current) {
          dragRef.current = null;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }
      }}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
      onDoubleClick={(e) => {
        e.preventDefault();
        retroSounds.playDetentClick();
        onDoubleClick();
      }}
    >
      <div className="hw-wt-knob-barrel">
        <div className="hw-wt-knob-knurl" aria-hidden="true" />
        <div className="hw-wt-knob-track" aria-hidden="true">
          <span
            className={`hw-wt-knob-indicator${
              isOff ? " hw-wt-knob-indicator--off" : ""
            }`}
            style={{ left: `${indicatorLeftPct}%` }}
          />
        </div>
      </div>
      <div className="hw-wt-knob-base" />
    </button>
  );
}

export function WalkieTalkieShell({
  wsStatus,
  clockRttMs,
  isPlaying,
  isAdmin,
  hasActiveRoom,
  nudgeCooldownSec,
  nudgeBusy,
  volume,
  muted,
  sfxVolume,
  presence,
  onSendNudge,
  onOpenSettings,
  onVolumeChange,
  onToggleMute,
  onSfxVolumeChange,
  onTogglePresence,
  onKnobOsd,
  modalOverlay,
  children,
}: WalkieTalkieShellProps) {
  const lastNonZeroSfxRef = useRef<number>(sfxVolume > 0.01 ? sfxVolume : 0.6);
  if (sfxVolume > 0.01) {
    lastNonZeroSfxRef.current = sfxVolume;
  }

  const antennaLedState = isPlaying
    ? "amber"
    : wsStatus === "connected"
      ? "green"
      : wsStatus === "connecting"
        ? "amber"
        : "off";

  const connectionTelemetry =
    wsStatus === "connected"
      ? `Połączono · ${clockRttMs}ms · v0.1.0`
      : wsStatus === "connecting"
        ? "Łączenie... · v0.1.0"
        : "Rozłączono · v0.1.0";

  const volumePct = muted ? 0 : Math.round(volume * 100);
  const sfxPct = Math.round(sfxVolume * 100);
  const pttDisabled = !hasActiveRoom || nudgeCooldownSec > 0 || nudgeBusy;

  return (
    <div className="hw-wt-shell">
      {/* Top 180px transparent zone: slim whip antenna + two working rotary knobs (VOL & SFX) */}
      <div className="hw-wt-top-zone">
        <div
          className="hw-wt-antenna"
          data-tauri-drag-region
          title={connectionTelemetry}
        >
          <div className="hw-wt-antenna-tip" data-tauri-drag-region>
            <LedPip
              state={antennaLedState}
              pulse={isPlaying || wsStatus === "connecting"}
              label="Status anteny"
            />
          </div>
          <div className="hw-wt-antenna-mast" data-tauri-drag-region />
          <div className="hw-wt-antenna-strain" data-tauri-drag-region />
          <div className="hw-wt-antenna-collar" data-tauri-drag-region />
        </div>

        <div className="hw-wt-knobs-group">
          <RotaryKnob
            label="Głośność"
            value={volume}
            muted={muted}
            tooltip={`Głośność: ${volumePct}% (kółko / przeciągnij / 2× klik wycisz)`}
            onChange={(next) => {
              onVolumeChange(next);
              onKnobOsd?.(`Głośność: ${Math.round(next * 100)}%`);
            }}
            onDoubleClick={() => {
              onToggleMute();
              const nextMuted = !muted;
              onKnobOsd?.(
                nextMuted
                  ? "Głośność: Wyciszono"
                  : `Głośność: ${Math.round(volume * 100)}%`,
              );
            }}
          />

          <RotaryKnob
            label="Efekty SFX"
            value={sfxVolume}
            muted={sfxVolume <= 0.005}
            tooltip={`SFX: ${sfxPct}% (kółko / przeciągnij / 2× klik wycisz)`}
            onChange={(next) => {
              onSfxVolumeChange(next);
              onKnobOsd?.(`SFX: ${Math.round(next * 100)}%`);
            }}
            onDoubleClick={() => {
              const next = sfxVolume > 0.01 ? 0 : lastNonZeroSfxRef.current;
              onSfxVolumeChange(next);
              onKnobOsd?.(`SFX: ${Math.round(next * 100)}%`);
            }}
          />
        </div>
      </div>

      {/* Unified sculpted polymer DMR body + 26px left PTT rail + 26px right presence switch rail */}
      <div className="hw-wt-body-wrap">
        {/* Left Outer Rail: Protruding Yellow Ribbed Rubber PTT (Szturchnij) */}
        <div className="hw-wt-left-rail">
          <button
            type="button"
            className="hw-wt-side-ptt"
            disabled={pttDisabled}
            onClick={onSendNudge}
            aria-label="Szturchnij"
            title={
              nudgeCooldownSec > 0
                ? `Szturchnij (odczekaj ${nudgeCooldownSec}s)`
                : "Szturchnij"
            }
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
            <span className="hw-wt-side-ptt-label">
              {nudgeCooldownSec > 0 ? `${nudgeCooldownSec}s` : "PTT"}
            </span>
          </button>

          <div className="hw-wt-bumper hw-wt-bumper--left" aria-hidden="true" />
        </div>

        <div className="hw-wt-chassis">
          {/* Micro-Silkscreen Shoulder Markings Directly Beneath VOL / SFX Knobs */}
          <div
            data-tauri-drag-region
            style={{
              height: 11,
              display: "flex",
              alignItems: "center",
              justifyContent: "flex-end",
              paddingRight: 10,
              gap: 14,
              flexShrink: 0,
              cursor: "grab",
            }}
          >
            <span
              data-tauri-drag-region
              className="hw-silkscreen"
              style={{
                width: 44,
                textAlign: "center",
                fontSize: 8,
                letterSpacing: "0.14em",
                color: muted ? "#d43f35" : "#8b939c",
              }}
            >
              VOL
            </span>
            <span
              data-tauri-drag-region
              className="hw-silkscreen"
              style={{
                width: 44,
                textAlign: "center",
                fontSize: 8,
                letterSpacing: "0.14em",
                color: sfxVolume <= 0.005 ? "#d43f35" : "#8b939c",
              }}
            >
              SFX
            </span>
          </div>

          {/* Slim Top Title Bar (28px, Window Drag Region) */}
          <header
            data-tauri-drag-region
            style={{
              height: 28,
              padding: "0 2px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexShrink: 0,
              cursor: "grab",
            }}
          >
            <span
              data-tauri-drag-region
              className="hw-silkscreen"
              style={{
                color: "#c8d0d8",
                fontSize: 10,
                letterSpacing: "0.14em",
                whiteSpace: "nowrap",
              }}
            >
              Media Share
            </span>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 4,
                flexShrink: 0,
              }}
            >
              <TactileKey
                type="button"
                variant="default"
                onClick={onOpenSettings}
                style={{
                  minHeight: 24,
                  minWidth: 26,
                  padding: "0 6px",
                  fontSize: 12,
                  lineHeight: 1,
                }}
                aria-label="Ustawienia"
                title={isAdmin ? "Ustawienia / Admin" : "Ustawienia"}
              >
                ⚙
              </TactileKey>

              <TactileKey
                type="button"
                variant="default"
                onClick={() => void handleWindowMinimize()}
                style={{
                  minHeight: 24,
                  minWidth: 24,
                  padding: "0 6px",
                  fontSize: 11,
                  lineHeight: 1,
                }}
                aria-label="Minimalizuj okno"
                title="Minimalizuj"
              >
                _
              </TactileKey>

              <TactileKey
                type="button"
                variant="danger"
                onClick={() => void handleWindowClose()}
                style={{
                  minHeight: 24,
                  minWidth: 24,
                  padding: "0 6px",
                  fontSize: 12,
                  lineHeight: 1,
                }}
                aria-label="Zamknij okno"
                title="Zamknij"
              >
                ×
              </TactileKey>
            </div>
          </header>

          {/* Unified Handheld Transceiver Interior */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
              gap: 8,
              position: "relative",
            }}
          >
            {children}
          </div>

          <span
            className={`hw-wt-dnd-silkscreen${
              presence === "afk" ? " hw-wt-dnd-silkscreen--active" : ""
            }`}
            aria-hidden="true"
          >
            DND
          </span>

          {modalOverlay}
        </div>

        {/* Right Outer Rail: True Side-Profile Mute/DND Slide Switch */}
        <div className="hw-wt-right-rail">
          <button
            type="button"
            className={`hw-wt-dnd${
              presence === "afk" ? " hw-wt-dnd--active" : ""
            }`}
            onClick={onTogglePresence}
            aria-label={presence === "online" ? "Dostępny" : "Nie przeszkadzać (DND)"}
            aria-pressed={presence === "afk"}
            title={`${
              presence === "online" ? "Dostępny (DND wył.)" : "Nie przeszkadzać (DND wł.)"
            } · ${connectionTelemetry}`}
          >
            <span className="hw-wt-dnd-collar" aria-hidden="true">
              <span className="hw-wt-dnd-armed" />
              <span className="hw-wt-dnd-lug">
                <span className="hw-wt-dnd-stem" />
                <span className="hw-wt-dnd-cap" />
              </span>
            </span>
          </button>

          <div className="hw-wt-bumper hw-wt-bumper--right" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
