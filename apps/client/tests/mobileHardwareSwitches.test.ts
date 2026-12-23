import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MobileHardwareSwitches } from "../src/components/hardware/MobileHardwareSwitches";
import {
  LIVE_TOGGLE_DEBOUNCE_MS,
  LONG_PRESS_LIVE_TOGGLE_MS,
  shouldAllowContextMenuToggle,
} from "../src/hooks/useLongPressLiveToggle";

describe("MobileHardwareSwitches", () => {
  it("renders twin vertical HUD and PWR toggle switches with silkscreen labels", () => {
    const html = renderToStaticMarkup(
      createElement(MobileHardwareSwitches, {
        androidOverlayEnabled: true,
        androidOverlayPermitted: true,
        androidRadioActive: true,
        presence: "online",
      }),
    );

    expect(html).toContain('class="hw-vtoggle-group"');
    expect(html).toContain('class="hw-vtoggle hw-vtoggle--hud is-on"');
    expect(html).toContain('class="hw-vtoggle hw-vtoggle--pwr is-on"');
    expect(html).toContain('role="switch"');
    expect(html).toContain(">HUD<");
    expect(html).toContain(">PWR<");
    expect(html.match(/aria-checked="true"/g)).toHaveLength(2);
  });

  it("dims HUD and reports unchecked when radio is off or permission is missing", () => {
    const html = renderToStaticMarkup(
      createElement(MobileHardwareSwitches, {
        androidOverlayEnabled: true,
        androidOverlayPermitted: false,
        androidRadioActive: false,
        presence: "online",
      }),
    );

    expect(html).toContain("hw-vtoggle--hud is-dim");
    expect(html).not.toContain("hw-vtoggle--pwr is-on");
    expect(html.match(/aria-checked="false"/g)).toHaveLength(2);
  });
});

describe("useLongPressLiveToggle helpers", () => {
  it("prevents duplicate contextmenu toggles right after a long-press", () => {
    expect(LONG_PRESS_LIVE_TOGGLE_MS).toBe(450);
    expect(shouldAllowContextMenuToggle(1000, 1000 + LIVE_TOGGLE_DEBOUNCE_MS - 1)).toBe(false);
    expect(shouldAllowContextMenuToggle(1000, 1000 + LIVE_TOGGLE_DEBOUNCE_MS + 1)).toBe(true);
  });
});
