import { LedPip } from "./hardware/LedPip";
import type { LedState } from "./hardware/LedPip";

export type PresenceToastTone = "online" | "offline" | "nudge";

export interface PresenceToastItem {
  id: string;
  username: string;
  subtitle: string;
  tone?: PresenceToastTone;
}

interface PresenceToastStackProps {
  toasts: readonly PresenceToastItem[];
  onDismiss: (id: string) => void;
}

function ledStateForTone(tone: PresenceToastTone | undefined): LedState {
  switch (tone) {
    case "offline":
      return "red";
    case "nudge":
      return "amber";
    case "online":
    default:
      return "green";
  }
}

export function PresenceToastStack({
                                     toasts,
                                     onDismiss,
                                   }: PresenceToastStackProps) {
  if (toasts.length === 0) {
    return null;
  }

  return (
    <aside
      className="hw-toast-stack"
      aria-live="polite"
      aria-label="Powiadomienia o obecności znajomych"
    >
      {toasts.map((toast) => (
        <div key={toast.id} className="hw-presence-toast" role="status">
          <div className="hw-presence-toast-cavity">
            <div style={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", gap: 3 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <LedPip state={ledStateForTone(toast.tone)} />
                <strong
                  style={{
                    fontSize: 11.5,
                    color: "#f5a623",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {toast.username}
                </strong>
              </div>
              <p
                style={{
                  margin: 0,
                  fontSize: 10.5,
                  color: "#c8d0d8",
                  lineHeight: 1.35,
                  overflowWrap: "anywhere",
                }}
              >
                {toast.subtitle}
              </p>
            </div>
            <button
              type="button"
              className="hw-presence-toast-close"
              aria-label="Zamknij powiadomienie"
              onClick={() => onDismiss(toast.id)}
            >
              ×
            </button>
          </div>
        </div>
      ))}
    </aside>
  );
}
