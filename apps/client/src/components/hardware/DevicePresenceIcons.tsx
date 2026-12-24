import type { ClientDeviceKind } from "@media-share/shared";

const DEVICE_ORDER: readonly ClientDeviceKind[] = ["desktop", "mobile", "web"];

export function sortDeviceKinds(
  devices?: readonly ClientDeviceKind[],
): ClientDeviceKind[] {
  if (!devices || devices.length === 0) {
    return [];
  }
  const present = new Set(devices);
  return DEVICE_ORDER.filter((kind) => present.has(kind));
}

export interface DevicePresenceIconsProps {
  devices?: readonly ClientDeviceKind[];
  size?: number;
}

const DEVICE_META: Record<
  ClientDeviceKind,
  { label: string; color: string }
> = {
  desktop: {
    label: "Połączony na komputerze",
    color: "#ffd27d",
  },
  mobile: {
    label: "Połączony na telefonie",
    color: "#6be4ff",
  },
  web: {
    label: "Połączony w przeglądarce",
    color: "#86efac",
  },
};

function DeviceIconSvg({
  kind,
  size,
}: {
  kind: ClientDeviceKind;
  size: number;
}) {
  if (kind === "desktop") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
      >
        <rect
          x="1.75"
          y="2.5"
          width="12.5"
          height="8.5"
          rx="1.25"
          stroke="currentColor"
          strokeWidth="1.4"
        />
        <path
          d="M6 13.25H10M8 11V13.25"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (kind === "mobile") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
      >
        <rect
          x="4.25"
          y="1.75"
          width="7.5"
          height="12.5"
          rx="1.4"
          stroke="currentColor"
          strokeWidth="1.4"
        />
        <circle cx="8" cy="11.75" r="0.8" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.35" />
      <ellipse
        cx="8"
        cy="8"
        rx="2.6"
        ry="6"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <path d="M2.25 8H13.75" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

export function DevicePresenceIcons({
  devices,
  size = 13,
}: DevicePresenceIconsProps) {
  const ordered = sortDeviceKinds(devices);
  if (ordered.length === 0) {
    return null;
  }
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        flexShrink: 0,
      }}
    >
      {ordered.map((kind) => {
        const meta = DEVICE_META[kind];
        return (
          <span
            key={kind}
            title={meta.label}
            aria-label={meta.label}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              color: meta.color,
              lineHeight: 0,
            }}
          >
            <DeviceIconSvg kind={kind} size={size} />
          </span>
        );
      })}
    </span>
  );
}
