import { useId } from "react";
import type { InputHTMLAttributes } from "react";

export interface HardwareFaderProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange"> {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  onChange: (value: number) => void;
}

const TICK_COUNT = 11;

export function HardwareFader({
  label,
  value,
  min = 0,
  max = 100,
  step = 1,
  unit = "%",
  onChange,
  id,
  className = "",
  ...rest
}: HardwareFaderProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const clamped = Math.min(max, Math.max(min, value));

  return (
    <div className={`hw-fader ${className}`.trim()}>
      <div className="hw-fader-header">
        <label htmlFor={inputId} className="hw-silkscreen">
          {label}
        </label>
        <output htmlFor={inputId} className="hw-fader-readout">
          {String(Math.round(clamped)).padStart(3, "0")}
          {unit}
        </output>
      </div>
      <div className="hw-fader-track-wrap">
        <input
          id={inputId}
          type="range"
          min={min}
          max={max}
          step={step}
          value={clamped}
          onChange={(e) => onChange(Number(e.target.value))}
          className="hw-fader-input"
          {...rest}
        />
        <div className="hw-fader-ticks" aria-hidden="true">
          {Array.from({ length: TICK_COUNT }, (_, idx) => (
            <span
              key={idx}
              className={`hw-fader-tick ${idx % 5 === 0 ? "hw-fader-tick--major" : ""}`.trim()}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
