import type { HTMLAttributes } from "react";

export interface SpeakerGrilleProps extends HTMLAttributes<HTMLDivElement> {
  height?: number;
}

export function SpeakerGrille({
  height = 28,
  className = "",
  style,
  ...rest
}: SpeakerGrilleProps) {
  return (
    <div
      className={`hw-grille ${className}`.trim()}
      aria-hidden="true"
      style={{ height, width: "100%", ...style }}
      {...rest}
    />
  );
}
