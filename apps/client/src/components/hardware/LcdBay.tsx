import type { HTMLAttributes, ReactNode } from "react";

export interface LcdBayProps extends HTMLAttributes<HTMLDivElement> {
  label?: string;
  statusText?: string;
  children?: ReactNode;
}

export function LcdBay({
  label,
  statusText,
  className = "",
  children,
  ...rest
}: LcdBayProps) {
  return (
    <div className={`hw-lcd-bezel ${className}`.trim()} {...rest}>
      <div className="hw-lcd-glass" style={{ padding: "8px 10px" }}>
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
              }}
            >
              <span>{label ?? ""}</span>
              {statusText && <span className="hw-lcd-dim">{statusText}</span>}
            </div>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}
