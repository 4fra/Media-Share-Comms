import { usePlutomierz } from "../../hooks/usePlutomierz";
import {
  formatPlutaValue,
  plutometerRatio,
} from "../../utils/plutomierz";

export function PlutometerGauge() {
  const { value, activeUsers, status, lastUpdatedMs, reconnect } =
    usePlutomierz();

  const offline = status === "offline";
  const gaugeValue = offline ? null : value;
  const pointerPct =
    gaugeValue === null ? 0 : Math.max(0, Math.min(1, plutometerRatio(gaugeValue))) * 100;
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
      onClick={(event) => {
        event.stopPropagation();
        reconnect();
      }}
      onMouseDown={(event) => event.stopPropagation()}
      aria-label={`Plutomierz: ${formatPlutaValue(value)} Plut (${statusLabel})`}
      title={titleParts.join(" · ")}
    >
      <span
        className={`hw-plutometer-led hw-plutometer-led--${status}`}
        aria-hidden="true"
      />
      <span className="hw-plutometer-brand" aria-hidden="true">
        PLUT
      </span>
      <span className="hw-plutometer-track" aria-hidden="true">
        <span className="hw-plutometer-scale" />
        <span className="hw-plutometer-ticks" />
        <span
          className="hw-plutometer-pointer"
          style={{ left: `${pointerPct.toFixed(2)}%` }}
        />
      </span>
      <span className="hw-plutometer-readout" aria-hidden="true">
        {readout}
      </span>
    </button>
  );
}
