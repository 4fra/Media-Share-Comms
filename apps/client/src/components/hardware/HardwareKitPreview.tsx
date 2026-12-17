import { useState } from "react";
import "../../styles/hardware-tokens.css";
import "../../styles/hardware-surfaces.css";
import { ChassisPlate } from "./ChassisPlate";
import { HardwareFader } from "./HardwareFader";
import { LcdBay } from "./LcdBay";
import { LedPip } from "./LedPip";
import type { LedState } from "./LedPip";
import { SpeakerGrille } from "./SpeakerGrille";
import { TactileKey } from "./TactileKey";

const MOCK_QUEUE = [
  { slot: "01", code: "CLIP-408", title: "synth_test_loop.mp4", dur: "00:18", owner: "JED" },
  { slot: "02", code: "CLIP-409", title: "garage_cam_clip.webm", dur: "00:12", owner: "DAN" },
  { slot: "03", code: "IMG-112", title: "schematic_rev3.png", dur: "00:08", owner: "KAI" },
];

const INITIAL_COMMS = [
  { ts: "22:14:03", call: "DAN", msg: "CH-04 LOCKED // SYNC +02MS" },
  { ts: "22:14:19", call: "JED", msg: "QUEUED CLIP-408 [18S]" },
  { ts: "22:14:42", call: "SYS", msg: "PREBUFFER READY // 720P" },
];

export function HardwareKitPreview() {
  const [vol, setVol] = useState(72);
  const [sfx, setSfx] = useState(45);
  const [muted, setMuted] = useState(false);
  const [rxActive, setRxActive] = useState(true);
  const [txActive, setTxActive] = useState(false);
  const [monitorMode, setMonitorMode] = useState<"main" | "cue">("main");
  const [pwrLed, setPwrLed] = useState<LedState>("green");
  const [syncLed, setSyncLed] = useState<LedState>("amber");
  const [commsLog, setCommsLog] = useState(INITIAL_COMMS);

  const pushLog = (call: string, msg: string) => {
    const now = new Date();
    const ts = now.toTimeString().slice(0, 8);
    setCommsLog((prev) => [...prev.slice(-3), { ts, call, msg }]);
  };

  const handleNudge = () => {
    setSyncLed("amber");
    pushLog("TX!", "NUDGE SIGNAL DISPATCHED");
  };

  const handleToggleTx = () => {
    setTxActive((prev) => {
      const next = !prev;
      pushLog("PTT", next ? "CARRIER ENGAGED // TX" : "CARRIER RELEASED");
      return next;
    });
  };

  return (
    <div
      style={{
        minHeight: "100vh",
        backgroundColor: "#0e1012",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
        boxSizing: "border-box",
      }}
    >
      <ChassisPlate
        variant="matte"
        screws
        style={{
          width: 1100,
          height: 700,
          padding: "22px 24px",
          boxSizing: "border-box",
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        {/* Top Transceiver Bezel & Speaker Strip */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "220px 1fr 290px",
            alignItems: "center",
            gap: 16,
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            <span className="hw-silkscreen" style={{ color: "#c2c9d1", fontSize: 10 }}>
              MS-COMMS // MK-IV
            </span>
            <span className="hw-silkscreen">TACTICAL TRANSCEIVER BENCH</span>
          </div>

          <SpeakerGrille height={26} />

          <div
            className="hw-recessed"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "6px 12px",
            }}
          >
            <button
              type="button"
              onClick={() => setPwrLed((s) => (s === "green" ? "off" : "green"))}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                background: "none",
                border: "none",
                padding: 0,
                cursor: "pointer",
              }}
            >
              <LedPip state={pwrLed} label="Power LED" />
              <span className="hw-silkscreen">PWR</span>
            </button>

            <button
              type="button"
              onClick={() => setRxActive((v) => !v)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                background: "none",
                border: "none",
                padding: 0,
                cursor: "pointer",
              }}
            >
              <LedPip state={rxActive ? "green" : "off"} label="RX LED" />
              <span className="hw-silkscreen">RX</span>
            </button>

            <button
              type="button"
              onClick={handleToggleTx}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                background: "none",
                border: "none",
                padding: 0,
                cursor: "pointer",
              }}
            >
              <LedPip state={txActive ? "red" : "off"} pulse={txActive} label="TX LED" />
              <span className="hw-silkscreen">TX</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setSyncLed((s) =>
                  s === "amber" ? "green" : s === "green" ? "red" : "amber",
                )
              }
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                background: "none",
                border: "none",
                padding: 0,
                cursor: "pointer",
              }}
            >
              <LedPip state={syncLed} pulse={syncLed === "amber"} label="Sync LED" />
              <span className="hw-silkscreen">SYNC</span>
            </button>
          </div>
        </div>

        <hr className="hw-seam" />

        {/* Center Main Bench: Dual LCD Bays + Gunmetal Control Deck */}
        <div
          style={{
            flex: 1,
            display: "grid",
            gridTemplateColumns: "1.35fr 1fr",
            gap: 16,
            minHeight: 0,
          }}
        >
          {/* Left Column: Primary Amber LCDs */}
          <div style={{ display: "flex", flexDirection: "column", gap: 14, minHeight: 0 }}>
            <LcdBay
              label="CH-04 // MEDIA QUEUE"
              statusText={`MODE:${monitorMode.toUpperCase()}  VOL:${muted ? "MUTE" : `${vol}%`}`}
              style={{ flex: 1 }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                <div
                  className="hw-lcd-dim"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "34px 78px 1fr 54px 42px",
                    gap: 8,
                    fontSize: 10.5,
                  }}
                >
                  <span>SLT</span>
                  <span>ID</span>
                  <span>PAYLOAD</span>
                  <span>DUR</span>
                  <span>OP</span>
                </div>
                {MOCK_QUEUE.map((row, idx) => (
                  <div
                    key={row.slot}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "34px 78px 1fr 54px 42px",
                      gap: 8,
                      padding: "4px 5px",
                      backgroundColor:
                        idx === 0 ? "rgba(245, 166, 35, 0.1)" : "transparent",
                      borderLeft:
                        idx === 0
                          ? "2px solid #f5a623"
                          : "2px solid rgba(122, 83, 20, 0.35)",
                    }}
                  >
                    <span>{row.slot}</span>
                    <span className="hw-lcd-dim">{row.code}</span>
                    <span
                      style={{
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {row.title}
                    </span>
                    <span>{row.dur}</span>
                    <span className="hw-lcd-dim">{row.owner}</span>
                  </div>
                ))}
              </div>
            </LcdBay>

            <LcdBay
              label="COMMS TELEMETRY"
              statusText={txActive ? "TX CARRIER" : "SQUELCH OPEN"}
              style={{ flex: 1 }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {commsLog.map((entry, idx) => (
                  <div
                    key={`${entry.ts}-${idx}`}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "74px 42px 1fr",
                      gap: 8,
                      fontSize: 12,
                    }}
                  >
                    <span className="hw-lcd-dim">{entry.ts}</span>
                    <span>[{entry.call}]</span>
                    <span>{entry.msg}</span>
                  </div>
                ))}
              </div>
            </LcdBay>
          </div>

          {/* Right Column: Brushed Gunmetal Sub-Panel */}
          <ChassisPlate
            variant="brushed"
            screws
            style={{
              padding: "18px 18px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: 14,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <span className="hw-silkscreen">AUDIO GAIN MATRIX</span>
                <span className="hw-silkscreen">REV 1.0</span>
              </div>

              <HardwareFader
                label="MASTER VOL"
                value={vol}
                onChange={(next) => {
                  setVol(next);
                  if (muted && next > 0) setMuted(false);
                }}
              />

              <HardwareFader label="SFX / BEEP" value={sfx} onChange={setSfx} />
            </div>

            <hr className="hw-seam" />

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <span className="hw-silkscreen">ROUTING &amp; MONITOR KEYS</span>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(2, 1fr)",
                  gap: 8,
                }}
              >
                <TactileKey
                  variant="primary"
                  active={monitorMode === "main"}
                  led={monitorMode === "main" ? "green" : "off"}
                  onClick={() => {
                    setMonitorMode("main");
                    pushLog("BUS", "MONITOR -> MAIN");
                  }}
                >
                  MAIN BUS
                </TactileKey>

                <TactileKey
                  variant="default"
                  active={monitorMode === "cue"}
                  led={monitorMode === "cue" ? "amber" : "off"}
                  onClick={() => {
                    setMonitorMode("cue");
                    pushLog("BUS", "MONITOR -> CUE");
                  }}
                >
                  CUE MON
                </TactileKey>

                <TactileKey
                  variant="default"
                  active={muted}
                  led={muted ? "red" : "off"}
                  onClick={() => {
                    setMuted((m) => {
                      const next = !m;
                      pushLog("AUD", next ? "OUTPUT MUTED" : "OUTPUT ACTIVE");
                      return next;
                    });
                  }}
                >
                  MUTE OUT
                </TactileKey>

                <TactileKey
                  variant="default"
                  active={rxActive}
                  led={rxActive ? "green" : "off"}
                  onClick={() => {
                    setRxActive((r) => {
                      const next = !r;
                      pushLog("RX", next ? "RECEIVER ARMED" : "RECEIVER STANDBY");
                      return next;
                    });
                  }}
                >
                  RX GATE
                </TactileKey>
              </div>
            </div>

            <hr className="hw-seam" />

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <span className="hw-silkscreen">TACTICAL DISPATCH</span>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 8,
                }}
              >
                <TactileKey variant="alert" onClick={handleNudge}>
                  NUDGE CH
                </TactileKey>

                <TactileKey
                  variant="danger"
                  active={txActive}
                  led={txActive ? "amber" : "off"}
                  onClick={handleToggleTx}
                >
                  {txActive ? "TX LIVE" : "PTT / TX"}
                </TactileKey>
              </div>
            </div>
          </ChassisPlate>
        </div>

        <hr className="hw-seam" />

        {/* Bottom Acoustic Grille & Status Footer */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 220px",
            alignItems: "center",
            gap: 16,
          }}
        >
          <SpeakerGrille height={20} />
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "flex-end",
              gap: 10,
            }}
          >
            <LedPip state="green" />
            <span className="hw-silkscreen">HARDWARE KIT // ?KIT=1</span>
          </div>
        </div>
      </ChassisPlate>
    </div>
  );
}
