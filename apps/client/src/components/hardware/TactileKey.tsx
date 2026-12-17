import type { ButtonHTMLAttributes, ReactNode } from "react";
import { LedPip } from "./LedPip";
import type { LedState } from "./LedPip";

export type TactileKeyVariant = "default" | "primary" | "alert" | "danger";

export interface TactileKeyProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: TactileKeyVariant;
  active?: boolean;
  led?: LedState;
  children?: ReactNode;
}

export function TactileKey({
  variant = "default",
  active = false,
  led,
  className = "",
  type = "button",
  children,
  ...rest
}: TactileKeyProps) {
  const variantClass = variant !== "default" ? `hw-key--${variant}` : "";

  return (
    <button
      type={type}
      data-pressed={active ? "true" : undefined}
      aria-pressed={active || undefined}
      className={`hw-key ${variantClass} ${className}`.trim()}
      {...rest}
    >
      {led !== undefined && <LedPip state={led} />}
      <span>{children}</span>
    </button>
  );
}
