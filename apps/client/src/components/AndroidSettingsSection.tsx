import type { AndroidRadioMode } from "../services/androidBridge";
import { LedPip } from "./hardware/LedPip";
import { TactileKey } from "./hardware/TactileKey";

export interface AndroidSettingsSectionProps {
  radioMode: AndroidRadioMode;
  radioActive: boolean;
  overlayEnabled: boolean;
  overlayPermitted: boolean;
  onToggleOverlay: () => void;
  onToggleRadioPower: () => void;
  onRequestOverlayPermission: () => void;
  onOpenBatterySettings: () => void;
}

function describeMode(mode: AndroidRadioMode): {
  label: string;
  detail: string;
  led: "green" | "amber" | "red" | "off";
} {
  switch (mode) {
    case "hud":
      return {
        label: "HUD NAD APKAMI",
        detail: "Wszystkie 4 nakładki + audio na żywo nad innymi aplikacjami.",
        led: "green",
      };
    case "background":
      return {
        label: "TŁO (ZELLO)",
        detail: "Brak okienek nad ekranem. Głosówki/PTT grają w tle + powiadomienia.",
        led: "amber",
      };
    case "dnd":
      return {
        label: "DND (CISZA)",
        detail: "Brak nakładek, dźwięków i powiadomień. Status widoczny na kanale.",
        led: "red",
      };
    case "off":
    default:
      return {
        label: "WYŁĄCZONE",
        detail: "Usługa radia zatrzymana, WebSocket rozłączony (0% baterii).",
        led: "off",
      };
  }
}

export function AndroidSettingsSection({
  radioMode,
  radioActive,
  overlayEnabled,
  overlayPermitted,
  onToggleOverlay,
  onToggleRadioPower,
  onRequestOverlayPermission,
  onOpenBatterySettings,
}: AndroidSettingsSectionProps) {
  const modeInfo = describeMode(radioMode);

  return (
    <>
      <hr className="hw-seam" />
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span className="hw-silkscreen" style={{ fontSize: 9.5, color: "#8b939c" }}>
          Android · Tryb Zello i nakładki
        </span>

        <div
          className="hw-recessed"
          style={{
            padding: "8px 10px",
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontFamily: "var(--hw-font-mono)",
                fontSize: 10.5,
                color: "#f5a623",
                fontWeight: 700,
              }}
            >
              <LedPip state={modeInfo.led} pulse={radioMode === "hud"} />
              {modeInfo.label}
            </span>
            <TactileKey
              variant={radioActive ? "danger" : "primary"}
              onClick={onToggleRadioPower}
              style={{ minHeight: 32, padding: "4px 10px", fontSize: 9.5 }}
            >
              {radioActive ? "Wyłącz radio" : "Włącz radio"}
            </TactileKey>
          </div>

          <span style={{ fontSize: 10, color: "#b7c0c9", lineHeight: 1.35 }}>
            {modeInfo.detail}
          </span>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              paddingTop: 2,
            }}
          >
            <span style={{ fontSize: 10, color: "#d6dce2" }}>
              Nakładki nad innymi aplikacjami (HUD)
            </span>
            <TactileKey
              variant={overlayEnabled ? "primary" : "default"}
              onClick={onToggleOverlay}
              aria-pressed={overlayEnabled}
              style={{ minHeight: 32, padding: "4px 10px", fontSize: 9.5 }}
            >
              {overlayEnabled ? "ON" : "OFF"}
            </TactileKey>
          </div>

          {!overlayPermitted && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 5,
                padding: "6px 8px",
                border: "1px solid rgba(245, 166, 35, 0.35)",
                borderRadius: 4,
                backgroundColor: "rgba(245, 166, 35, 0.08)",
              }}
            >
              <span style={{ fontSize: 9.5, color: "#ffd27d", lineHeight: 1.35 }}>
                Zgoda jest dobrowolna. Umożliwia wyświetlanie filmów, dymków czatu,
                toastów i efektu subskrypcji nad innymi aplikacjami. Bez niej radio
                działa w trybie TŁO (powiadomienia + audio PTT).
              </span>
              <TactileKey
                variant="primary"
                onClick={onRequestOverlayPermission}
                style={{ minHeight: 32, fontSize: 9.5 }}
              >
                Przyznaj zgodę „Nad innymi aplikacjami”
              </TactileKey>
            </div>
          )}

          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, paddingTop: 2 }}>
            <TactileKey
              variant="default"
              onClick={onOpenBatterySettings}
              style={{ minHeight: 32, padding: "4px 10px", fontSize: 9.5 }}
            >
              Bateria (praca 24/7)
            </TactileKey>
          </div>

          <span style={{ fontSize: 9.5, color: "#8b939c", lineHeight: 1.35 }}>
            Wskazówka: użyj „Udostępnij → Media Share Comms” w TikToku, YouTube lub
            Galerii, aby szybko wysłać link/plik do aktywnego kanału.
          </span>
        </div>
      </div>
    </>
  );
}
