import { usePlutomierz } from "../../hooks/usePlutomierz";
import {
  buildPlutometerSegments,
  formatPlutaValue,
} from "../../utils/plutomierz";

function UsersIcon() {
  return (
    <svg
      className="hw-plutometer-user-icon"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="6" cy="3.6" r="2.1" />
      <path d="M1.9 10.4c.35-2.35 1.85-3.75 4.1-3.75s3.75 1.4 4.1 3.75" />
    </svg>
  );
}

export function PlutometerGauge() {
  const { value, activeUsers, status, lastUpdatedMs, reconnect } =
    usePlutomierz();

  const offline = status === "offline";
  const interactive = offline;
  const segments = buildPlutometerSegments(offline ? null : value);
  const readout = offline ? "OFF" : formatPlutaValue(value);
  const usersText =
    activeUsers === null ? "--" : String(Math.max(0, activeUsers));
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
    offline ? "Kliknij, aby połączyć ponownie" : null,
  ].filter(Boolean);

  return (
    <div
      className={`hw-plutometer hw-plutometer--${status}${
        interactive ? " is-interactive" : ""
      }`}
      role={interactive ? "button" : "img"}
      tabIndex={interactive ? 0 : undefined}
      aria-label={`Plutomierz: ${formatPlutaValue(value)} Plut (${statusLabel}), ${usersText} aktywnych`}
      title={titleParts.join(" · ")}
      onClick={
        interactive
          ? (event) => {
              event.stopPropagation();
              reconnect();
            }
          : undefined
      }
      onKeyDown={
        interactive
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                reconnect();
              }
            }
          : undefined
      }
      onMouseDown={(event) => event.stopPropagation()}
    >
      <span className="hw-plutometer-face">
        <span
          className={`hw-plutometer-led hw-plutometer-led--${status}`}
          aria-hidden="true"
        />
        <span className="hw-plutometer-brand" aria-hidden="true">
          PLUT
        </span>

        <span className="hw-plutometer-bargraph" aria-hidden="true">
          {segments.map((segment) => (
            <span
              key={segment.index}
              className={`hw-plutometer-seg hw-plutometer-seg--${segment.color}${
                segment.lit ? " is-lit" : ""
              }`}
            />
          ))}
        </span>

        <span
          className="hw-plutometer-users"
          aria-hidden="true"
          title="Aktywni użytkownicy Plutomierza"
        >
          <UsersIcon />
          <span>{usersText}</span>
        </span>

        <span className="hw-plutometer-readout" aria-hidden="true">
          {readout}
        </span>
      </span>
      <span className="hw-plutometer-glass" aria-hidden="true" />
    </div>
  );
}
