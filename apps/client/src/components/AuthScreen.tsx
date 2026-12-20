import { useState } from "react";
import type { FormEvent } from "react";
import { loginRequestSchema, registerRequestSchema } from "@media-share/shared";
import type { AuthResponse } from "@media-share/shared";
import { ApiClientError, apiClient } from "../services/apiClient";
import { retroSounds } from "../services/retroSounds";
import { normalizeServerBaseUrl } from "../services/storage";
import { CLIENT_VERSION } from "../utils/mediaLimits";
import { LedPip } from "./hardware/LedPip";
import { TactileKey } from "./hardware/TactileKey";

function isTauriEnvironment(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function handleWindowMinimize(): Promise<void> {
  if (!isTauriEnvironment()) {
    return;
  }
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().minimize();
  } catch {
    // Gracefully no-op outside Tauri or if window action is unavailable.
  }
}

async function handleWindowClose(): Promise<void> {
  if (!isTauriEnvironment()) {
    return;
  }
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().close();
  } catch {
    // Gracefully no-op outside Tauri or if window action is unavailable.
  }
}

interface AuthScreenProps {
  initialServerUrl: string;
  restoringSession: boolean;
  sessionMessage: string | null;
  onAuthenticated: (serverUrl: string, auth: AuthResponse) => void;
}

type AuthTab = "login" | "register";

export function AuthScreen({
  initialServerUrl,
  restoringSession,
  sessionMessage,
  onAuthenticated,
}: AuthScreenProps) {
  const [tab, setTab] = useState<AuthTab>("login");
  const [serverUrl, setServerUrl] = useState(initialServerUrl);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [serverPassword, setServerPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    let normalizedUrl: string;
    try {
      normalizedUrl = normalizeServerBaseUrl(serverUrl);
    } catch (err) {
      retroSounds.playErrorBonk();
      setError(err instanceof Error ? err.message : "Nieprawidłowy adres serwera.");
      return;
    }

    if (tab === "login") {
      const check = loginRequestSchema.safeParse({
        username: username.trim(),
        password,
      });
      if (!check.success) {
        retroSounds.playErrorBonk();
        setError(check.error.issues[0]?.message ?? "Sprawdź login i hasło.");
        return;
      }

      setSubmitting(true);
      try {
        const result = await apiClient.login(normalizedUrl, check.data);
        retroSounds.playSuccess();
        onAuthenticated(normalizedUrl, result);
      } catch (err) {
        retroSounds.playErrorBonk();
        if (err instanceof ApiClientError) {
          setError(err.message);
        } else {
          setError("Nie udało się zalogować.");
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const check = registerRequestSchema.safeParse({
      username: username.trim(),
      password,
      serverPassword,
    });
    if (!check.success) {
      retroSounds.playErrorBonk();
      setError(check.error.issues[0]?.message ?? "Sprawdź pola rejestracji.");
      return;
    }

    setSubmitting(true);
    try {
      const result = await apiClient.register(normalizedUrl, check.data);
      retroSounds.playSuccess();
      onAuthenticated(normalizedUrl, result);
    } catch (err) {
      retroSounds.playErrorBonk();
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError("Rejestracja nie powiodła się.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="hw-auth-viewport" data-window="main">
      <section
        className="hw-auth-chassis hw-lcd-scroll"
        aria-label="Logowanie do Media Share Comms"
      >
        <header className="hw-auth-top-strip" data-tauri-drag-region>
          <span
            data-tauri-drag-region
            style={{ display: "inline-flex", alignItems: "center", gap: 8 }}
          >
            <LedPip
              state="amber"
              pulse={submitting || restoringSession}
              label="Status połączenia"
            />
            <span
              data-tauri-drag-region
              className="hw-silkscreen"
              style={{ color: "#d6dce2", fontSize: 10.5, letterSpacing: "0.14em" }}
            >
              MEDIA SHARE
            </span>
            <span className="hw-badge" data-tauri-drag-region>
              v{CLIENT_VERSION}
            </span>
          </span>

          <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
            <TactileKey
              type="button"
              variant="default"
              onClick={() => void handleWindowMinimize()}
              style={{
                minHeight: 24,
                minWidth: 24,
                padding: "0 6px",
                fontSize: 11,
                lineHeight: 1,
              }}
              aria-label="Minimalizuj okno"
              title="Minimalizuj"
            >
              _
            </TactileKey>
            <TactileKey
              type="button"
              variant="danger"
              onClick={() => void handleWindowClose()}
              style={{
                minHeight: 24,
                minWidth: 24,
                padding: "0 6px",
                fontSize: 12,
                lineHeight: 1,
              }}
              aria-label="Zamknij okno"
              title="Zamknij"
            >
              ×
            </TactileKey>
          </div>
        </header>

        <hr className="hw-seam" />

        <div className="hw-auth-body">
          {restoringSession ? (
            <div
              className="hw-info-box"
              style={{ display: "flex", alignItems: "center", gap: 8 }}
            >
              <LedPip state="amber" pulse />
              <span>Automatyczne logowanie z zapisanej sesji...</span>
            </div>
          ) : (
            <>
              {sessionMessage && <div className="hw-info-box">{sessionMessage}</div>}

              <div className="hw-auth-tabs" role="tablist">
                <TactileKey
                  type="button"
                  role="tab"
                  aria-selected={tab === "login"}
                  active={tab === "login"}
                  led={tab === "login" ? "amber" : "off"}
                  onClick={() => {
                    retroSounds.playClick();
                    setTab("login");
                    setError(null);
                  }}
                >
                  Logowanie
                </TactileKey>
                <TactileKey
                  type="button"
                  role="tab"
                  aria-selected={tab === "register"}
                  active={tab === "register"}
                  led={tab === "register" ? "amber" : "off"}
                  onClick={() => {
                    retroSounds.playClick();
                    setTab("register");
                    setError(null);
                  }}
                >
                  Rejestracja
                </TactileKey>
              </div>

              <form
                onSubmit={(e) => void handleSubmit(e)}
                style={{ display: "flex", flexDirection: "column", gap: 10 }}
              >
                <label className="hw-field-label">
                  Adres serwera
                  <input
                    type="text"
                    className="hw-input"
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    placeholder="http://localhost:3000"
                    autoComplete="url"
                    required
                  />
                </label>

                <label className="hw-field-label">
                  Nazwa użytkownika (3–24 znaki)
                  <input
                    type="text"
                    className="hw-input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="np. FreddiFan"
                    autoComplete="username"
                    minLength={3}
                    maxLength={24}
                    required
                  />
                </label>

                <label className="hw-field-label">
                  Hasło konta (min. 8 znaków)
                  <input
                    type="password"
                    className="hw-input"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    autoComplete={tab === "login" ? "current-password" : "new-password"}
                    minLength={8}
                    maxLength={128}
                    required
                  />
                </label>

                {tab === "register" && (
                  <label className="hw-field-label">
                    Hasło dołączenia do serwera
                    <input
                      type="password"
                      className="hw-input"
                      value={serverPassword}
                      onChange={(e) => setServerPassword(e.target.value)}
                      placeholder="Hasło ustalone przez administratora"
                      minLength={4}
                      maxLength={128}
                      required
                    />
                  </label>
                )}

                {error && (
                  <div className="hw-error-box" role="alert">
                    {error}
                  </div>
                )}

                <TactileKey
                  type="submit"
                  variant="primary"
                  disabled={submitting}
                  style={{ width: "100%", marginTop: 4, minHeight: 36 }}
                >
                  {submitting
                    ? "Łączenie..."
                    : tab === "login"
                      ? "Zaloguj się i połącz"
                      : "Utwórz konto i dołącz"}
                </TactileKey>
              </form>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
