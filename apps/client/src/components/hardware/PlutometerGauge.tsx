import { useId } from "react";
import { usePlutomierz } from "../../hooks/usePlutomierz";
import {
  PLUTA_DOMAIN_MAX,
  PLUTA_DOMAIN_MIN,
  formatPlutaValue,
  plutaNeedleAngleDeg,
  plutometerRatio,
} from "../../utils/plutomierz";

const CENTER_X = 100;
const CENTER_Y = 94;
const ARC_RADIUS = 68;

interface ArcZone {
  from: number;
  to: number;
  color: string;
}

const ARC_ZONES: readonly ArcZone[] = [
  { from: -30, to: -20, color: "#d64a43" },
  { from: -20, to: 10, color: "#e2b44f" },
  { from: 10, to: 35, color: "#62c98a" },
  { from: 35, to: 50, color: "#2f9c63" },
];

function polarPoint(angleDeg: number, radius: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: CENTER_X + radius * Math.cos(rad),
    y: CENTER_Y - radius * Math.sin(rad),
  };
}

function valueToArcAngle(value: number): number {
  const clamped = Math.max(PLUTA_DOMAIN_MIN, Math.min(PLUTA_DOMAIN_MAX, value));
  return 180 - plutometerRatio(clamped) * 180;
}

function arcPath(fromValue: number, toValue: number, radius: number): string {
  const startAngle = valueToArcAngle(fromValue);
  const endAngle = valueToArcAngle(toValue);
  const start = polarPoint(startAngle, radius);
  const end = polarPoint(endAngle, radius);
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

const TICK_VALUES = [-30, -20, -10, 0, 10, 20, 30, 40, 50];
const LABEL_VALUES = [
  { value: -30, text: "-30" },
  { value: 10, text: "10" },
  { value: 50, text: "50" },
];

export function PlutometerGauge() {
  const gradientId = useId();
  const { value, activeUsers, status, lastUpdatedMs, reconnect } =
    usePlutomierz();

  const offline = status === "offline";
  const gaugeValue =
    status === "online" || status === "connecting" ? (value ?? 0) : null;
  const needleAngle =
    gaugeValue === null ? -90 : plutaNeedleAngleDeg(gaugeValue);
  const readout = offline ? "OFF" : formatPlutaValue(value);
  const statusLabel =
    status === "online"
      ? "ONLINE"
      : status === "connecting"
        ? "ŁĄCZENIE"
        : "OFFLINE";
  const lastUpdatedLabel =
    lastUpdatedMs !== null
      ? new Date(lastUpdatedMs).toLocaleTimeString("pl-PL", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })
      : null;
  const titleParts = [
    `Plutomierz: ${statusLabel}`,
    value !== null ? `${formatPlutaValue(value)} Plut` : null,
    activeUsers !== null ? `${activeUsers} aktywnych` : null,
    lastUpdatedLabel ? `aktualizacja ${lastUpdatedLabel}` : null,
    "Kliknij, aby połączyć ponownie",
  ].filter(Boolean);

  return (
    <button
      type="button"
      className={`hw-plutometer hw-plutometer--${status}`}
      onClick={reconnect}
      aria-label={`Plutomierz: ${formatPlutaValue(value)} Plut (${statusLabel})`}
      title={titleParts.join(" · ")}
    >
      <span
        className="hw-plutometer-screw hw-plutometer-screw--tl"
        aria-hidden="true"
      />
      <span
        className="hw-plutometer-screw hw-plutometer-screw--tr"
        aria-hidden="true"
      />
      <span
        className="hw-plutometer-screw hw-plutometer-screw--bl"
        aria-hidden="true"
      />
      <span
        className="hw-plutometer-screw hw-plutometer-screw--br"
        aria-hidden="true"
      />

      <span className="hw-plutometer-bezel">
        <svg
          className="hw-plutometer-svg"
          viewBox="0 0 200 118"
          role="img"
          aria-hidden="true"
        >
          <defs>
            <radialGradient id={gradientId} cx="50%" cy="72%" r="72%">
              <stop offset="0%" stopColor="#27372d" />
              <stop offset="55%" stopColor="#131b18" />
              <stop offset="100%" stopColor="#0a0e0d" />
            </radialGradient>
          </defs>
          <rect x="0" y="0" width="200" height="118" fill={`url(#${gradientId})`} />
          <path
            d={arcPath(-30, 50, ARC_RADIUS)}
            fill="none"
            stroke="rgba(0,0,0,0.55)"
            strokeWidth="15"
            strokeLinecap="round"
          />
          {ARC_ZONES.map((zone) => (
            <path
              key={zone.from}
              d={arcPath(zone.from, zone.to, ARC_RADIUS)}
              fill="none"
              stroke={zone.color}
              strokeWidth="10"
            />
          ))}
          {TICK_VALUES.map((tick) => {
            const angle = 180 - plutometerRatio(tick) * 180;
            const outer = polarPoint(angle, 55);
            const inner = polarPoint(angle, tick % 20 === 0 ? 46 : 49);
            return (
              <line
                key={tick}
                x1={inner.x}
                y1={inner.y}
                x2={outer.x}
                y2={outer.y}
                stroke={tick % 20 === 0 ? "#d8c9a6" : "#8f948d"}
                strokeWidth={tick % 20 === 0 ? 2.4 : 1.4}
                strokeLinecap="round"
              />
            );
          })}
          {LABEL_VALUES.map((label) => {
            const angle = 180 - plutometerRatio(label.value) * 180;
            const pos = polarPoint(angle, 34);
            return (
              <text
                key={label.value}
                x={pos.x}
                y={pos.y + 3}
                textAnchor="middle"
                className="hw-plutometer-scale-label"
              >
                {label.text}
              </text>
            );
          })}
          <text
            x={CENTER_X}
            y={CENTER_Y - 15}
            textAnchor="middle"
            className="hw-plutometer-face-label"
          >
            PLUT
          </text>
          <g
            className="hw-plutometer-needle"
            style={{
              transform: `rotate(${needleAngle}deg)`,
              transformOrigin: `${CENTER_X}px ${CENTER_Y}px`,
            }}
          >
            <line
              x1={CENTER_X}
              y1={CENTER_Y - 2}
              x2={CENTER_X}
              y2={CENTER_Y - 52}
              stroke="#1d1406"
              strokeWidth="4.2"
              strokeLinecap="round"
              opacity="0.65"
            />
            <line
              x1={CENTER_X}
              y1={CENTER_Y - 2}
              x2={CENTER_X}
              y2={CENTER_Y - 52}
              stroke="#ffd27d"
              strokeWidth="2.3"
              strokeLinecap="round"
            />
            <circle
              cx={CENTER_X}
              cy={CENTER_Y - 52}
              r="2.1"
              fill="#ffe7b0"
            />
          </g>
          <circle
            cx={CENTER_X}
            cy={CENTER_Y}
            r="9"
            fill="#14191b"
            stroke="#07090b"
            strokeWidth="2"
          />
          <circle
            cx={CENTER_X}
            cy={CENTER_Y}
            r="3.2"
            fill="#8b7350"
            stroke="#2b2315"
            strokeWidth="1"
          />
        </svg>
        <span className="hw-plutometer-glass" aria-hidden="true" />
      </span>

      <span className="hw-plutometer-footer">
        <span className="hw-plutometer-brand">
          <span
            className={`hw-plutometer-led hw-plutometer-led--${status}`}
            aria-hidden="true"
          />
          PLUTOMIERZ
        </span>
        <span className="hw-plutometer-readout" aria-hidden="true">
          {readout}
        </span>
        <span
          className="hw-plutometer-users"
          aria-hidden="true"
          title="Aktywni użytkownicy Plutomierza"
        >
          ● {activeUsers ?? "--"}
        </span>
      </span>
    </button>
  );
}
