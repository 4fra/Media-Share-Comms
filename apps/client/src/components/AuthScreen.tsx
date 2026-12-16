import { useState } from "react";
import type { FormEvent } from "react";
import { loginRequestSchema, registerRequestSchema } from "@media-share/shared";
import type { AuthResponse } from "@media-share/shared";
import { ApiClientError, apiClient } from "../services/apiClient";
import { retroSounds } from "../services/retroSounds";
import { normalizeServerBaseUrl } from "../services/storage";
import { BuddyFishMascot, PajamaStarBadge } from "./RetroIcons";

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
    <main className="auth-viewport" data-window="main">
      <div className="auth-bubbles" aria-hidden="true">
        <div className="auth-bubble" style={{ width: 92, height: 92, top: "10%", left: "8%" }} />
        <div className="auth-bubble" style={{ width: 54, height: 54, top: "24%", left: "16%" }} />
        <div className="auth-bubble" style={{ width: 120, height: 120, bottom: "12%", right: "10%" }} />
        <div className="auth-bubble" style={{ width: 64, height: 64, top: "15%", right: "18%" }} />
      </div>

      <section className="aero-panel auth-card" aria-label="Logowanie do Media Share Comms">
        <div className="aero-titlebar">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <PajamaStarBadge size={18} />
            Media Share Comms — Połączenie
          </span>
          <span className="aero-pill">v0.1.0</span>
        </div>

        <div className="auth-body">
          <div className="auth-brand">
            <BuddyFishMascot size={50} />
            <div>
              <h1>Media Share Comms</h1>
              <p>Wspólne oglądanie klipów ze znajomymi w stylu Frutiger Aero</p>
            </div>
          </div>

          {restoringSession ? (
            <div className="aero-alert aero-alert-info" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="job-spinner" />
              <span>Automatyczne logowanie z zapisanej sesji...</span>
            </div>
          ) : (
            <>
              {sessionMessage && (
                <div className="aero-alert aero-alert-info">{sessionMessage}</div>
              )}

              <div className="aero-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "login"}
                  className={`aero-tab ${tab === "login" ? "active" : ""}`}
                  onClick={() => {
                    retroSounds.playClick();
                    setTab("login");
                    setError(null);
                  }}
                >
                  Logowanie
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "register"}
                  className={`aero-tab ${tab === "register" ? "active" : ""}`}
                  onClick={() => {
                    retroSounds.playClick();
                    setTab("register");
                    setError(null);
                  }}
                >
                  Rejestracja
                </button>
              </div>

              <form className="auth-form" onSubmit={(e) => void handleSubmit(e)}>
                <label className="aero-label">
                  Adres serwera
                  <input
                    type="text"
                    className="aero-input"
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    placeholder="http://localhost:3000"
                    autoComplete="url"
                    required
                  />
                </label>

                <label className="aero-label">
                  Nazwa użytkownika (3–24 znaki)
                  <input
                    type="text"
                    className="aero-input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="np. FreddiFan"
                    autoComplete="username"
                    minLength={3}
                    maxLength={24}
                    required
                  />
                </label>

                <label className="aero-label">
                  Hasło konta (min. 8 znaków)
                  <input
                    type="password"
                    className="aero-input"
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
                  <label className="aero-label">
                    Hasło dołączenia do serwera
                    <input
                      type="password"
                      className="aero-input"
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
                  <div className="aero-alert aero-alert-error" role="alert">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  className="aero-btn aero-btn-green"
                  disabled={submitting}
                  style={{ marginTop: 4, padding: "9px 16px", fontSize: 13.5 }}
                >
                  {submitting
                    ? "Łączenie..."
                    : tab === "login"
                      ? "Zaloguj się i połącz"
                      : "Utwórz konto i dołącz"}
                </button>
              </form>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
