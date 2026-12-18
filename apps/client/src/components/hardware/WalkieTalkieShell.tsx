import type { ReactNode } from "react";
import type { WsConnectionStatus } from "../../services/wsClient";
import { LedPip } from "./LedPip";
import { SpeakerGrille } from "./SpeakerGrille";
import { TactileKey } from "./TactileKey";

export interface WalkieTalkieShellProps {
  wsStatus: WsConnectionStatus;
  isPlaying: boolean;
  isAdmin: boolean;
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

function TorxScrew({
  top,
  right,
  bottom,
  left,
}: {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}) {
  return (
    <span
      className="hw-wt-screw-bezel"
      aria-hidden="true"
      style={{ top, right, bottom, left }}
    >
      <span className="hw-wt-screw">
        <svg width="7" height="7" viewBox="0 0 10 10" fill="none">
          <path
            d="M5 1.1L6.1 2.5L7.9 2.3L7.5 4.1L9 5L7.5 5.9L7.9 7.7L6.1 7.5L5 8.9L3.9 7.5L2.1 7.7L2.5 5.9L1 5L2.5 4.1L2.1 2.3L3.9 2.5L5 1.1Z"
            fill="#0a0c0e"
          />
        </svg>
      </span>
    </span>
  );
}

export function WalkieTalkieShell({
  wsStatus,
  isPlaying,
  isAdmin,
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

  return (
    <div className="hw-wt-shell">
      {/* Top 200px transparent zone with tall flexible whip antenna & rotary knob */}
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

      {/* Rugged molded radio body with beveled side bumpers */}
      <div className="hw-wt-body-wrap">
        <div className="hw-wt-bumper hw-wt-bumper--left" aria-hidden="true" />

        <div className="hw-wt-chassis">
          {/* Recessed Corner Torx Screws */}
          <TorxScrew top={5} left={5} />
          <TorxScrew top={5} right={5} />
          <TorxScrew bottom={5} left={5} />
          <TorxScrew bottom={5} right={5} />

          {/* Top Bezel Bar (Window Drag Region — full title, zero ellipsis) */}
          <header
            data-tauri-drag-region
            className="hw-brushed"
            style={{
              padding: "5px 9px",
              margin: "0 14px",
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
                color: "#dce2e8",
                fontSize: 10,
                letterSpacing: "0.1em",
                whiteSpace: "nowrap",
              }}
            >
              Media Share Comms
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
                  padding: "2px 8px",
                  fontSize: 9,
                  letterSpacing: "0.08em",
                  whiteSpace: "nowrap",
                }}
                title={isAdmin ? "Ustawienia i panel admina" : "Ustawienia"}
              >
                Ustawienia
              </TactileKey>

              <TactileKey
                type="button"
                variant="default"
                onClick={() => void handleWindowMinimize()}
                style={{
                  minHeight: 24,
                  minWidth: 24,
                  padding: "2px 6px",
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
                  padding: "2px 6px",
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

          {/* Wide Authentic Perforated Acoustic Speaker Grille Band */}
          <div className="hw-wt-speaker-band" data-tauri-drag-region>
            <div data-tauri-drag-region style={{ pointerEvents: "none" }}>
              <SpeakerGrille height={20} />
            </div>
            <span
              data-tauri-drag-region
              className="hw-silkscreen"
              style={{
                fontSize: 8,
                letterSpacing: "0.16em",
                color: "#7f8893",
                whiteSpace: "nowrap",
              }}
            >
              Głośnik
            </span>
            <div data-tauri-drag-region style={{ pointerEvents: "none" }}>
              <SpeakerGrille height={20} />
            </div>
          </div>

          {/* Main Handheld Vertical Content */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
              gap: 7,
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
