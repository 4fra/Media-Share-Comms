import { BuddyFishMascot, StatusOrb } from "./RetroIcons";

export interface PresenceToastItem {
  id: string;
  username: string;
  subtitle: string;
}

interface PresenceToastStackProps {
  toasts: readonly PresenceToastItem[];
  onDismiss: (id: string) => void;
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
      className="toast-stack"
      aria-live="polite"
      aria-label="Powiadomienia o obecności znajomych"
    >
      {toasts.map((toast) => (
        <div key={toast.id} className="msn-toast" role="status">
          <div className="msn-toast-bar">
            <span>Media Share Messenger</span>
            <button
              type="button"
              className="msn-toast-close"
              aria-label="Zamknij powiadomienie"
              onClick={() => onDismiss(toast.id)}
            >
              ×
            </button>
          </div>
          <div className="msn-toast-content">
            <BuddyFishMascot size={36} />
            <div className="msn-toast-text">
              <strong>
                <StatusOrb status="online" size={12} />
                {toast.username}
              </strong>
              <p>{toast.subtitle}</p>
            </div>
          </div>
        </div>
      ))}
    </aside>
  );
}
