import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  adminBroadcastUpdateRequestSchema,
  changeServerPasswordRequestSchema,
} from "@media-share/shared";
import type {
  AdminCleanupResponse,
  AdminStatsResponse,
  RoomBanEntry,
  RoomSummary,
} from "@media-share/shared";
import { ApiClientError, apiClient } from "../services/apiClient";
import { retroSounds } from "../services/retroSounds";
import type { WsConnectionStatus } from "../services/wsClient";
import { CLIENT_VERSION, formatBytes } from "../utils/mediaLimits";

interface AdminDiagnosticsPanelProps {
  serverBaseUrl: string;
  token: string;
  activeRoom: RoomSummary | null;
  isAdmin: boolean;
  canModerate: boolean;
  wsStatus: WsConnectionStatus;
  clockRttMs: number;
  clockOffsetMs: number;
  isTauri: boolean;
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString("pl-PL", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function AdminDiagnosticsPanel({
  serverBaseUrl,
  token,
  activeRoom,
  isAdmin,
  canModerate,
  wsStatus,
  clockRttMs,
  clockOffsetMs,
  isTauri,
}: AdminDiagnosticsPanelProps) {
  // --- Server Admin Diagnostics ---
  const [stats, setStats] = useState<AdminStatsResponse | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);

  const [cleaning, setCleaning] = useState(false);
  const [cleanupResult, setCleanupResult] = useState<AdminCleanupResponse | null>(
    null,
  );
  const [cleanupError, setCleanupError] = useState<string | null>(null);

  // --- Server password rotation ---
  const [newServerPassword, setNewServerPassword] = useState("");
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMessage, setPwMessage] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);

  // --- Client update push (Admin) ---
  const [updateVersion, setUpdateVersion] = useState("");
  const [updateNotes, setUpdateNotes] = useState("");
  const [updateMandatory, setUpdateMandatory] = useState(false);
  const [fetchingRelease, setFetchingRelease] = useState(false);
  const [pushingUpdate, setPushingUpdate] = useState(false);
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  const [pushError, setPushError] = useState<string | null>(null);

  // --- Room bans ---
  const [bans, setBans] = useState<RoomBanEntry[]>([]);
  const [bansLoading, setBansLoading] = useState(false);
  const [bansError, setBansError] = useState<string | null>(null);
  const [unbanningUserId, setUnbanningUserId] = useState<string | null>(null);

  const fetchStats = useCallback(async () => {
    if (!isAdmin) {
      return;
    }
    setStatsLoading(true);
    setStatsError(null);
    try {
      const nextStats = await apiClient.getAdminStats(serverBaseUrl, token);
      setStats(nextStats);
    } catch (err) {
      setStatsError(
        err instanceof ApiClientError
          ? err.message
          : "Nie udało się pobrać statystyk serwera.",
      );
    } finally {
      setStatsLoading(false);
    }
  }, [isAdmin, serverBaseUrl, token]);

  const fetchBans = useCallback(async () => {
    if (!canModerate || !activeRoom) {
      setBans([]);
      return;
    }
    setBansLoading(true);
    setBansError(null);
    try {
      const res = await apiClient.listRoomBans(
        serverBaseUrl,
        token,
        activeRoom.id,
      );
      setBans(res.bans);
    } catch (err) {
      setBansError(
        err instanceof ApiClientError
          ? err.message
          : "Nie udało się pobrać listy banów pokoju.",
      );
    } finally {
      setBansLoading(false);
    }
  }, [activeRoom, canModerate, serverBaseUrl, token]);

  useEffect(() => {
    void fetchStats();
  }, [fetchStats]);

  useEffect(() => {
    void fetchBans();
  }, [fetchBans]);

  async function handleRunCleanup() {
    setCleaning(true);
    setCleanupError(null);
    setCleanupResult(null);
    try {
      const res = await apiClient.runAdminCleanup(serverBaseUrl, token);
      setCleanupResult(res);
      retroSounds.playSuccess();
      await fetchStats();
    } catch (err) {
      retroSounds.playErrorBonk();
      setCleanupError(
        err instanceof ApiClientError
          ? err.message
          : "Czyszczenie mediów nie powiodło się.",
      );
    } finally {
      setCleaning(false);
    }
  }

  async function handleRotateServerPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPwError(null);
    setPwMessage(null);

    const parsed = changeServerPasswordRequestSchema.safeParse({
      newServerPassword,
    });
    if (!parsed.success) {
      retroSounds.playErrorBonk();
      setPwError(
        parsed.error.issues[0]?.message ?? "Hasło musi mieć min. 4 znaki.",
      );
      return;
    }

    setPwSaving(true);
    try {
      await apiClient.changeServerPassword(serverBaseUrl, token, parsed.data);
      retroSounds.playSuccess();
      setNewServerPassword("");
      setPwMessage("Hasło rejestracji serwera zostało zmienione.");
    } catch (err) {
      retroSounds.playErrorBonk();
      setPwError(
        err instanceof ApiClientError
          ? err.message
          : "Nie udało się zmienić hasła serwera.",
      );
    } finally {
      setPwSaving(false);
    }
  }

  async function handleUnban(userId: string) {
    if (!activeRoom) {
      return;
    }
    setUnbanningUserId(userId);
    setBansError(null);
    try {
      await apiClient.unbanUser(serverBaseUrl, token, activeRoom.id, userId);
      retroSounds.playSuccess();
      setBans((prev) => prev.filter((b) => b.userId !== userId));
    } catch (err) {
      retroSounds.playErrorBonk();
      setBansError(
        err instanceof ApiClientError
          ? err.message
          : "Nie udało się odbanować użytkownika.",
      );
    } finally {
      setUnbanningUserId(null);
    }
  }

  async function handleFetchLatestRelease() {
    setFetchingRelease(true);
    setPushError(null);
    setPushMessage(null);
    try {
      const response = await fetch(
        "https://api.github.com/repos/Danrejk/Media-Share-Comms/releases/latest",
        {
          headers: {
            Accept: "application/vnd.github+json",
          },
        },
      );
      if (response.status === 404) {
        throw new Error(
          "Brak opublikowanych wydań na GitHub Releases (404). Najpierw uruchom workflow Release Desktop Client.",
        );
      }
      if (!response.ok) {
        throw new Error(
          `Nie udało się pobrać wydania z GitHuba (HTTP ${response.status}).`,
        );
      }
      const raw: unknown = await response.json();
      if (typeof raw !== "object" || raw === null) {
        throw new Error("Nieoczekiwana odpowiedź z API GitHub Releases.");
      }
      const release = raw as { tag_name?: unknown; body?: unknown };
      const tag =
        typeof release.tag_name === "string"
          ? release.tag_name.replace(/^v/i, "").trim()
          : "";
      if (!tag) {
        throw new Error(
          "Wydanie na GitHubie nie zawiera poprawnego numeru wersji (tag_name).",
        );
      }
      setUpdateVersion(tag);
      if (typeof release.body === "string" && release.body.trim().length > 0) {
        setUpdateNotes(release.body.trim().slice(0, 4000));
      }
      retroSounds.playSuccess();
      setPushMessage(`Pobrano dane wydania v${tag} z GitHuba.`);
    } catch (err) {
      retroSounds.playErrorBonk();
      setPushError(
        err instanceof Error
          ? err.message
          : "Nie udało się pobrać najnowszego wydania z GitHuba.",
      );
    } finally {
      setFetchingRelease(false);
    }
  }

  async function handleBroadcastUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPushError(null);
    setPushMessage(null);

    const parsed = adminBroadcastUpdateRequestSchema.safeParse({
      version: updateVersion,
      notes: updateNotes.trim() ? updateNotes.trim() : undefined,
      mandatory: updateMandatory,
    });
    if (!parsed.success) {
      retroSounds.playErrorBonk();
      setPushError(
        parsed.error.issues[0]?.message ??
          "Podaj poprawną wersję semver (np. 0.2.0).",
      );
      return;
    }

    setPushingUpdate(true);
    try {
      const result = await apiClient.broadcastClientUpdate(
        serverBaseUrl,
        token,
        parsed.data,
      );
      retroSounds.playSuccess();
      setPushMessage(
        `Wysłano powiadomienie o wersji v${result.version} do ${result.notifiedClients} klientów.`,
      );
    } catch (err) {
      retroSounds.playErrorBonk();
      setPushError(
        err instanceof ApiClientError
          ? err.message
          : "Nie udało się wysłać powiadomienia o aktualizacji.",
      );
    } finally {
      setPushingUpdate(false);
    }
  }

  const usedBytes = stats
    ? Math.max(stats.storage.usedBytes, stats.storage.dbTrackedBytes)
    : 0;
  const limitBytes = stats?.storage.limitBytes ?? 2 * 1024 * 1024 * 1024;
  const usagePercent = Math.min(
    100,
    Math.max(0, Math.round((usedBytes / Math.max(1, limitBytes)) * 100)),
  );
  const diskTone =
    usagePercent >= 85 ? "danger" : usagePercent >= 65 ? "warn" : "ok";

  return (
    <div className="admin-panel">
      {/* Connection Diagnostics (available in panel + control bar) */}
      <section className="admin-card">
        <div className="admin-card-header">
          <strong>Diagnostyka połączenia klienta</strong>
          <span className="aero-pill">Klient v{CLIENT_VERSION}</span>
        </div>
        <div className="admin-stats-grid">
          <div className="admin-stat-box">
            <span className="queue-sub">Stan WebSocket</span>
            <strong>{wsStatus}</strong>
          </div>
          <div className="admin-stat-box">
            <span className="queue-sub">RTT / Ping</span>
            <strong>{clockRttMs} ms</strong>
          </div>
          <div className="admin-stat-box">
            <span className="queue-sub">Offset zegara (Δt)</span>
            <strong>{clockOffsetMs >= 0 ? `+${clockOffsetMs}` : clockOffsetMs} ms</strong>
          </div>
          <div className="admin-stat-box">
            <span className="queue-sub">Środowisko</span>
            <strong>{isTauri ? "Tauri Desktop" : "Przeglądarka"}</strong>
          </div>
        </div>
      </section>

      {isAdmin && (
        <section className="admin-card">
          <div className="admin-card-header">
            <strong>Serwer i dysk mediów (Admin)</strong>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button
                type="button"
                className="aero-btn aero-btn-xs"
                disabled={statsLoading}
                onClick={() => {
                  retroSounds.playClick();
                  void fetchStats();
                }}
              >
                {statsLoading ? "Odświeżanie..." : "Odśwież"}
              </button>
              <button
                type="button"
                className="aero-btn aero-btn-xs aero-btn-amber"
                disabled={cleaning}
                onClick={() => {
                  retroSounds.playClick();
                  void handleRunCleanup();
                }}
              >
                {cleaning ? "Czyszczenie..." : "Wyczyść (24h / 2 GB)"}
              </button>
            </div>
          </div>

          {statsError && <div className="aero-alert aero-alert-error">{statsError}</div>}
          {cleanupError && (
            <div className="aero-alert aero-alert-error">{cleanupError}</div>
          )}
          {cleanupResult && (
            <div className="aero-alert aero-alert-success">
              Zakończono retencję: usunięto {cleanupResult.deletedFilesCount} wpisów (
              {cleanupResult.unlinkedFiles} plików z dysku, .tmp:{" "}
              {cleanupResult.staleTempRemoved}), zwolniono{" "}
              {formatBytes(cleanupResult.freedBytes)}.
            </div>
          )}

          {stats && (
            <>
              <div className="disk-usage-box">
                <div className="trim-header">
                  <span>Zajętość dysku mediów</span>
                  <span>
                    {formatBytes(usedBytes)} / {formatBytes(limitBytes)} ({usagePercent}%)
                  </span>
                </div>
                <div className="disk-bar-track" role="progressbar" aria-valuenow={usagePercent} aria-valuemin={0} aria-valuemax={100}>
                  <div
                    className={`disk-bar-fill ${diskTone}`}
                    style={{ width: `${usagePercent}%` }}
                  />
                </div>
                <span className="queue-sub">
                  Aktywne pliki w bazie: {stats.storage.activeMediaCount} (katalog:{" "}
                  {formatBytes(stats.storage.usedBytes)}, baza:{" "}
                  {formatBytes(stats.storage.dbTrackedBytes)})
                </span>
              </div>

              <div className="admin-stats-grid">
                <div className="admin-stat-box">
                  <span className="queue-sub">Użytkownicy</span>
                  <strong>{stats.usersCount}</strong>
                </div>
                <div className="admin-stat-box">
                  <span className="queue-sub">Online teraz</span>
                  <strong>{stats.onlineUsersCount}</strong>
                </div>
                <div className="admin-stat-box">
                  <span className="queue-sub">Pokoje (aktywne / wszystkie)</span>
                  <strong>
                    {stats.activeRoomsCount} / {stats.roomsCount}
                  </strong>
                </div>
                <div className="admin-stat-box">
                  <span className="queue-sub">yt-dlp · Serwer</span>
                  <strong>
                    {stats.ytdlpVersion ?? "n/d"} · v{stats.serverVersion}
                  </strong>
                </div>
              </div>
            </>
          )}

          <form
            onSubmit={(e) => void handleRotateServerPassword(e)}
            style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}
          >
            <span className="aero-label">Zmiana hasła rejestracji serwera</span>
            <div className="link-input-row">
              <input
                type="password"
                className="aero-input"
                value={newServerPassword}
                onChange={(e) => setNewServerPassword(e.target.value)}
                placeholder="Nowe hasło serwera (min. 4 znaki)"
                minLength={4}
                maxLength={128}
                required
              />
              <button
                type="submit"
                className="aero-btn aero-btn-sm aero-btn-amber"
                disabled={pwSaving}
              >
                {pwSaving ? "Zapisywanie..." : "Zmień hasło"}
              </button>
            </div>
            {pwError && <div className="aero-alert aero-alert-error">{pwError}</div>}
            {pwMessage && (
              <div className="aero-alert aero-alert-success">{pwMessage}</div>
            )}
          </form>
        </section>
      )}

      {isAdmin && (
        <section className="admin-card">
          <div className="admin-card-header">
            <strong>Aktualizacje klienta (Push do znajomych)</strong>
            <button
              type="button"
              className="aero-btn aero-btn-xs"
              disabled={fetchingRelease || pushingUpdate}
              onClick={() => {
                retroSounds.playClick();
                void handleFetchLatestRelease();
              }}
            >
              {fetchingRelease
                ? "Pobieranie..."
                : "Pobierz najnowszą wersję z GitHuba"}
            </button>
          </div>

          <form
            onSubmit={(e) => void handleBroadcastUpdate(e)}
            style={{ display: "flex", flexDirection: "column", gap: 8 }}
          >
            <label className="aero-label">
              Wersja klienta (semver, np. 0.2.0)
              <input
                type="text"
                className="aero-input"
                value={updateVersion}
                onChange={(e) => setUpdateVersion(e.target.value)}
                placeholder="np. 0.2.0"
                required
              />
            </label>

            <label className="aero-label">
              Opis zmian (opcjonalnie)
              <textarea
                className="aero-input"
                value={updateNotes}
                onChange={(e) => setUpdateNotes(e.target.value)}
                placeholder="Co nowego w tej wersji..."
                maxLength={4000}
                rows={3}
                style={{ resize: "vertical", minHeight: 62 }}
              />
            </label>

            <label className="autostart-check">
              <input
                type="checkbox"
                checked={updateMandatory}
                onChange={(e) => setUpdateMandatory(e.target.checked)}
              />
              <span>Wymagana aktualizacja (ukrywa przycisk „Później”)</span>
            </label>

            {pushError && (
              <div className="aero-alert aero-alert-error">{pushError}</div>
            )}
            {pushMessage && (
              <div className="aero-alert aero-alert-success">{pushMessage}</div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button
                type="submit"
                className="aero-btn aero-btn-sm aero-btn-green"
                disabled={pushingUpdate || fetchingRelease}
              >
                {pushingUpdate
                  ? "Wysyłanie..."
                  : "Wyślij powiadomienie do znajomych"}
              </button>
            </div>
          </form>
        </section>
      )}

      {canModerate && activeRoom && (
        <section className="admin-card">
          <div className="admin-card-header">
            <strong>Zbanowani w pokoju: {activeRoom.name}</strong>
            <button
              type="button"
              className="aero-btn aero-btn-xs"
              disabled={bansLoading}
              onClick={() => {
                retroSounds.playClick();
                void fetchBans();
              }}
            >
              {bansLoading ? "Ładowanie..." : "Odśwież bany"}
            </button>
          </div>

          {bansError && <div className="aero-alert aero-alert-error">{bansError}</div>}

          {bansLoading && bans.length === 0 ? (
            <span className="queue-sub">Ładowanie listy banów...</span>
          ) : bans.length === 0 ? (
            <span className="queue-sub">Brak zbanowanych użytkowników w tym pokoju.</span>
          ) : (
            <ul className="queue-list">
              {bans.map((ban) => (
                <li key={ban.userId} className="queue-row">
                  <div style={{ minWidth: 0 }}>
                    <div className="queue-title">{ban.username}</div>
                    <div className="queue-sub">
                      {ban.reason ? `Powód: ${ban.reason} · ` : ""}
                      {ban.bannedByUsername
                        ? `Zbanował: ${ban.bannedByUsername} · `
                        : ""}
                      {formatDateTime(ban.createdAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="aero-btn aero-btn-xs aero-btn-green"
                    disabled={unbanningUserId === ban.userId}
                    onClick={() => {
                      retroSounds.playClick();
                      void handleUnban(ban.userId);
                    }}
                  >
                    {unbanningUserId === ban.userId ? "Odbanowywanie..." : "Odbanuj"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
