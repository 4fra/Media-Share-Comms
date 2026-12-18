import type { ReactNode } from "react";
import type { WsConnectionStatus } from "../../services/wsClient";
import { LedPip } from "./LedPip";
import { TactileKey } from "./TactileKey";

export interface WalkieTalkieShellProps {
  wsStatus: WsConnectionStatus;
  isPlaying: boolean;
  isAdmin: boolean;
  hasActiveRoom: boolean;
  nudgeCooldownSec: number;
  nudgeBusy: boolean;
  onSendNudge: () => void;
  onOpenSettings: () => void;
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

export function WalkieTalkieShell({
  wsStatus,
  isPlaying,
  isAdmin,
  hasActiveRoom,
  nudgeCooldownSec,
  nudgeBusy,
  onSendNudge,
  onOpenSettings,
  children,
}: WalkieTalkieShellProps) {
  const antennaLedState = isPlaying
    ? "amber"
    : wsStatus === "connected"
      ? "green"
      : wsStatus === "connecting"
        ? "amber"
        : "off";

  const pttDisabled = !hasActiveRoom || nudgeCooldownSec > 0 || nudgeBusy;

  return (
    <div className="hw-wt-shell">
      {/* Top 180px transparent zone: tall slim whip antenna + knurled rotary knob */}
      <div className="hw-wt-top-zone">
        <div
          className="hw-wt-antenna"
          data-tauri-drag-region
          title={
            isPlaying
              ? "Odtwarzanie w toku"
              : wsStatus === "connected"
                ? "Połączono"
                : "Brak połączenia"
          }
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

        <div className="hw-wt-knob" data-tauri-drag-region aria-hidden="true">
          <div className="hw-wt-knob-cap" data-tauri-drag-region>
            <span className="hw-wt-knob-marker" />
          </div>
          <div className="hw-wt-knob-base" data-tauri-drag-region />
        </div>
      </div>

      {/* Unified molded DMR transceiver body + 26px left rail with protruding side PTT */}
      <div className="hw-wt-body-wrap">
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
          {/* Slim Top Title Bar (30px, Window Drag Region) */}
          <header
            data-tauri-drag-region
            style={{
              height: 30,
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
        </div>

        <div className="hw-wt-bumper hw-wt-bumper--right" aria-hidden="true" />
      </div>
    </div>
  );
}
