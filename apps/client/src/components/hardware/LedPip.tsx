import type { HTMLAttributes } from "react";

export type LedState = "off" | "green" | "amber" | "red";

export interface LedPipProps extends HTMLAttributes<HTMLSpanElement> {
  state: LedState;
  pulse?: boolean;
  label?: string;
}

export function LedPip({
  state,
  pulse = false,
  label,
  className = "",
  ...rest
}: LedPipProps) {
  const lensStateClass = `hw-led-lens--${state}`;
  const pulseClass = pulse && state !== "off" ? "hw-led-lens--pulse" : "";

  return (
    <span
      className={`hw-led-socket ${className}`.trim()}
      role="status"
      aria-label={label ?? `LED ${state}`}
      {...rest}
    >
      <span className={`hw-led-lens ${lensStateClass} ${pulseClass}`.trim()} />
    </span>
  );
}
