import type { HTMLAttributes, ReactNode } from "react";

export interface LcdBayProps extends HTMLAttributes<HTMLDivElement> {
  label?: string;
  statusText?: string;
  compact?: boolean;
  flush?: boolean;
  children?: ReactNode;
}

export function LcdBay({
  label,
  statusText,
  compact = false,
  flush = false,
  className = "",
  children,
  ...rest
}: LcdBayProps) {
  return (
    <div className={`hw-lcd-bezel ${className}`.trim()} {...rest}>
      <div
        className="hw-lcd-glass"
        style={{
          padding: flush ? 0 : compact ? "3px 7px" : "8px 10px",
        }}
      >
        <div className="hw-lcd-content">
          {(label || statusText) && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                paddingBottom: 5,
                marginBottom: 6,
                borderBottom: "1px solid rgba(245, 166, 35, 0.18)",
                fontSize: "10px",
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                flexShrink: 0,
              }}
            >
              <span style={{ whiteSpace: "nowrap" }}>{label ?? ""}</span>
              {statusText && (
                <span
                  className="hw-lcd-dim"
                  style={{
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    minWidth: 0,
                  }}
                >
                  {statusText}
                </span>
              )}
            </div>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}
