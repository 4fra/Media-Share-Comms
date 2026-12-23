import type { MouseEvent } from "react";
import type { ActivePresenceStatus } from "@media-share/shared";
import { nativeBridge } from "../../services/nativeBridge";
import { retroSounds } from "../../services/retroSounds";
import { isAndroidMobile } from "../../services/platform";
import { LedPip } from "./LedPip";

export interface MobileHardwareSwitchesProps {
  androidOverlayEnabled?: boolean;
  androidOverlayPermitted?: boolean;
  androidRadioActive?: boolean;
  presence: ActivePresenceStatus;
  onToggleAndroidOverlay?: () => void;
  onToggleAndroidRadioPower?: () => void;
}

/**
 * Twin vertical skeuomorphic panel toggle switches ("HUD" and "PWR") for the
 * Android walkie-talkie header plate. Matte silkscreen labels sit below the
 * recessed wells in the same style as MASTER / SFX under the rotary knobs.
 */
export function MobileHardwareSwitches({
  androidOverlayEnabled = false,
  androidOverlayPermitted = false,
  androidRadioActive = false,
  presence,
  onToggleAndroidOverlay,
  onToggleAndroidRadioPower,
}: MobileHardwareSwitchesProps) {
  const hudOn = Boolean(androidOverlayEnabled && androidOverlayPermitted);
  const pwrOn = Boolean(androidRadioActive);

  const hudLed: "off" | "green" | "amber" =
    !pwrOn || presence === "afk" ? "off" : hudOn ? "green" : "amber";
  const pwrLed: "green" | "red" = pwrOn ? "green" : "red";

  const hudTitle = !androidOverlayPermitted
    ? "Brak zgody na wyświetlanie nad innymi aplikacjami"
    : hudOn
      ? "Nakładki HUD włączone"
      : "Tryb tła (Zello)";

  return (
    <div className="hw-vtoggle-group" aria-label="Przełączniki sprzętowe radia">
      <button
        type="button"
        role="switch"
        aria-checked={hudOn}
        aria-label="Przełącz nakładki HUD nad innymi aplikacjami"
        title={hudTitle}
        className={`hw-vtoggle hw-vtoggle--hud${hudOn ? " is-on" : ""}${
          !pwrOn || presence === "afk" ? " is-dim" : ""
        }`}
        onClick={() => {
          void nativeBridge.triggerHaptic("click");
          retroSounds.playClick();
          onToggleAndroidOverlay?.();
        }}
      >
        <span className="hw-vtoggle-well" aria-hidden="true">
          <span className="hw-vtoggle-mark">I</span>
          <span className="hw-vtoggle-slot hw-vtoggle-slot--top" />
          <span className="hw-vtoggle-slot hw-vtoggle-slot--bottom" />
          <span className="hw-vtoggle-bat" />
          <span className="hw-vtoggle-mark">O</span>
        </span>
        <span className="hw-vtoggle-meta">
          <LedPip state={hudLed} />
          <span className="hw-vtoggle-label">HUD</span>
        </span>
      </button>

      <button
        type="button"
        role="switch"
        aria-checked={pwrOn}
        aria-label={pwrOn ? "Wyłącz radio" : "Włącz radio"}
        title={pwrOn ? "Wyłącz radio w tle" : "Włącz radio w tle"}
        className={`hw-vtoggle hw-vtoggle--pwr${pwrOn ? " is-on" : ""}`}
        onClick={() => {
          void nativeBridge.triggerHaptic("heavy");
          retroSounds.playClick();
          onToggleAndroidRadioPower?.();
        }}
      >
        <span className="hw-vtoggle-well" aria-hidden="true">
          <span className="hw-vtoggle-mark">I</span>
          <span className="hw-vtoggle-slot hw-vtoggle-slot--top" />
          <span className="hw-vtoggle-slot hw-vtoggle-slot--bottom" />
          <span className="hw-vtoggle-bat" />
          <span className="hw-vtoggle-mark">O</span>
        </span>
        <span className="hw-vtoggle-meta">
          <LedPip state={pwrLed} />
          <span className="hw-vtoggle-label">PWR</span>
        </span>
      </button>
    </div>
  );
}

export interface LiveModeSwitchProps {
  liveBroadcastMode: boolean;
  disabled?: boolean;
  onToggle: (e: MouseEvent<HTMLButtonElement>) => void;
}

/**
 * Shared vertical metallic LIVE mode toggle switch (PC + Android), matching the
 * twin HUD / PWR header toggles and replacing the hidden right-click gesture.
 */
export function LiveModeSwitch({
  liveBroadcastMode,
  disabled = false,
  onToggle,
}: LiveModeSwitchProps) {
  return (
    <span className="hw-vtoggle-single">
      <button
        type="button"
        role="switch"
        aria-checked={liveBroadcastMode}
        aria-label={
          liveBroadcastMode
            ? "Tryb transmisji NA ŻYWO włączony"
            : "Włącz tryb transmisji NA ŻYWO"
        }
        title={
          liveBroadcastMode
            ? "Tryb LIVE włączony — kliknij, aby wrócić do zwykłego nagrywania"
            : "Włącz tryb LIVE (transmisja na żywo dla kamery i głosówek)"
        }
        disabled={disabled}
        className={`hw-vtoggle hw-vtoggle--live${
          liveBroadcastMode ? " is-on is-live" : ""
        }`}
        onClick={(e) => {
          if (isAndroidMobile()) {
            void nativeBridge.triggerHaptic("click");
          }
          retroSounds.playClick();
          onToggle(e);
        }}
      >
        <span className="hw-vtoggle-well" aria-hidden="true">
          <span className="hw-vtoggle-mark">I</span>
          <span className="hw-vtoggle-slot hw-vtoggle-slot--top" />
          <span className="hw-vtoggle-slot hw-vtoggle-slot--bottom" />
          <span className="hw-vtoggle-bat" />
          <span className="hw-vtoggle-mark">O</span>
        </span>
        <span className="hw-vtoggle-meta">
          <LedPip
            state={liveBroadcastMode ? "red" : "off"}
            pulse={liveBroadcastMode}
          />
          <span className="hw-vtoggle-label">LIVE</span>
        </span>
      </button>
    </span>
  );
}
