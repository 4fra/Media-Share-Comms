import type { HTMLAttributes, ReactNode } from "react";

export interface ChassisPlateProps extends HTMLAttributes<HTMLDivElement> {
  variant?: "matte" | "brushed";
  screws?: boolean;
  children?: ReactNode;
}

function TorxScrew({ corner }: { corner: "tl" | "tr" | "bl" | "br" }) {
  const posStyle: React.CSSProperties = {
    position: "absolute",
    width: 10,
    height: 10,
    pointerEvents: "none",
    zIndex: 2,
    ...(corner === "tl" ? { top: 6, left: 6 } : {}),
    ...(corner === "tr" ? { top: 6, right: 6 } : {}),
    ...(corner === "bl" ? { bottom: 6, left: 6 } : {}),
    ...(corner === "br" ? { bottom: 6, right: 6 } : {}),
  };

  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 10 10"
      aria-hidden="true"
      style={posStyle}
    >
      <circle cx="5" cy="5" r="4.5" fill="#14171a" stroke="#080a0b" strokeWidth="0.75" />
      <circle cx="5" cy="5" r="3.4" fill="#2c3138" />
      <path
        d="M5 2.5 L5.7 3.7 L7.1 3.7 L6.3 5 L7.1 6.3 L5.7 6.3 L5 7.5 L4.3 6.3 L2.9 6.3 L3.7 5 L2.9 3.7 L4.3 3.7 Z"
        fill="#0d0f12"
      />
      <path
        d="M2.2 3.2 A3.4 3.4 0 0 1 7.8 3.2"
        fill="none"
        stroke="rgba(255,255,255,0.16)"
        strokeWidth="0.6"
      />
    </svg>
  );
}

export function ChassisPlate({
  variant = "matte",
  screws = false,
  className = "",
  children,
  ...rest
}: ChassisPlateProps) {
  const surfaceClass = variant === "brushed" ? "hw-brushed" : "hw-matte";

  return (
    <div className={`${surfaceClass} ${className}`.trim()} {...rest}>
      {screws && (
        <>
          <TorxScrew corner="tl" />
          <TorxScrew corner="tr" />
          <TorxScrew corner="bl" />
          <TorxScrew corner="br" />
        </>
      )}
      {children}
    </div>
  );
}
