import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  LiveModeSwitch,
  MobileHardwareSwitches,
} from "../src/components/hardware/MobileHardwareSwitches";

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

describe("LiveModeSwitch", () => {
  it("renders a vertical toggle switch and reflects is-on / is-live state", () => {
    const offHtml = renderToStaticMarkup(
      createElement(LiveModeSwitch, {
        liveBroadcastMode: false,
        onToggle: () => undefined,
      }),
    );
    expect(offHtml).toContain('class="hw-vtoggle-single"');
    expect(offHtml).toContain('class="hw-vtoggle hw-vtoggle--live"');
    expect(offHtml).toContain('class="hw-vtoggle-bat"');
    expect(offHtml).toContain('role="switch"');
    expect(offHtml).toContain('aria-checked="false"');
    expect(offHtml).not.toContain("is-live");

    const onHtml = renderToStaticMarkup(
      createElement(LiveModeSwitch, {
        liveBroadcastMode: true,
        onToggle: () => undefined,
      }),
    );
    expect(onHtml).toContain('aria-checked="true"');
    expect(onHtml).toContain("hw-vtoggle hw-vtoggle--live is-on is-live");
    expect(onHtml).toContain(">LIVE<");
  });
});
