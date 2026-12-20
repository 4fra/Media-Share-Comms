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
import { CLIENT_VERSION_DISPLAY, formatBytes } from "../utils/mediaLimits";
import { LedPip } from "./hardware/LedPip";
import { TactileKey } from "./hardware/TactileKey";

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
    <div className="hw-admin-panel">
      {/* Connection Diagnostics (available in panel + control bar) */}
      <section className="hw-admin-section">
        <div className="hw-admin-section-header">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <LedPip
              state={
                wsStatus === "connected"
                  ? "green"
                  : wsStatus === "connecting"
                    ? "amber"
                    : "red"
              }
            />
            <span className="hw-silkscreen" style={{ color: "#d6dce2" }}>
              Diagnostyka połączenia klienta
            </span>
          </span>
          <span className="hw-badge">Klient {CLIENT_VERSION_DISPLAY}</span>
        </div>
        <div className="hw-admin-stats-grid">
          <div className="hw-admin-stat-box">
            <span className="hw-field-hint">Stan WebSocket</span>
            <span className="hw-admin-stat-val">{wsStatus}</span>
          </div>
          <div className="hw-admin-stat-box">
            <span className="hw-field-hint">RTT / Ping</span>
            <span className="hw-admin-stat-val">{clockRttMs} ms</span>
          </div>
          <div className="hw-admin-stat-box">
            <span className="hw-field-hint">Offset zegara (Δt)</span>
            <span className="hw-admin-stat-val">
              {clockOffsetMs >= 0 ? `+${clockOffsetMs}` : clockOffsetMs} ms
            </span>
          </div>
          <div className="hw-admin-stat-box">
            <span className="hw-field-hint">Środowisko</span>
            <span className="hw-admin-stat-val">
              {isTauri ? "Tauri Desktop" : "Przeglądarka"}
            </span>
          </div>
        </div>
      </section>

      {isAdmin && (
        <section className="hw-admin-section">
          <div className="hw-admin-section-header">
            <span className="hw-silkscreen" style={{ color: "#d6dce2" }}>
              Serwer i dysk mediów (Admin)
            </span>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <TactileKey
                type="button"
                disabled={statsLoading}
                onClick={() => {
                  retroSounds.playClick();
                  void fetchStats();
                }}
                style={{ minHeight: 24, padding: "2px 8px", fontSize: 9 }}
              >
                {statsLoading ? "Odświeżanie..." : "Odśwież"}
              </TactileKey>
              <TactileKey
                type="button"
                variant="primary"
                disabled={cleaning}
                onClick={() => {
                  retroSounds.playClick();
                  void handleRunCleanup();
                }}
                style={{ minHeight: 24, padding: "2px 8px", fontSize: 9 }}
              >
                {cleaning ? "Czyszczenie..." : "Wyczyść (24h / 2 GB)"}
              </TactileKey>
            </div>
          </div>

          {statsError && <div className="hw-error-box">{statsError}</div>}
          {cleanupError && <div className="hw-error-box">{cleanupError}</div>}
          {cleanupResult && (
            <div className="hw-success-box">
              Zakończono retencję: usunięto {cleanupResult.deletedFilesCount} wpisów (
              {cleanupResult.unlinkedFiles} plików z dysku, .tmp:{" "}
              {cleanupResult.staleTempRemoved}), zwolniono{" "}
              {formatBytes(cleanupResult.freedBytes)}.
            </div>
          )}

          {stats && (
            <>
              <div
                className="hw-recessed"
                style={{ padding: "8px 10px", display: "flex", flexDirection: "column", gap: 5 }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 8,
                    fontSize: 11,
                    color: "#d6dce2",
                  }}
                >
                  <span>Zajętość dysku mediów</span>
                  <span style={{ color: "#f5a623" }}>
                    {formatBytes(usedBytes)} / {formatBytes(limitBytes)} ({usagePercent}%)
                  </span>
                </div>
                <div
                  className="hw-progress-track"
                  role="progressbar"
                  aria-valuenow={usagePercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className={`hw-progress-fill hw-progress-fill--${diskTone}`}
                    style={{ width: `${usagePercent}%` }}
                  />
                </div>
                <span className="hw-field-hint">
                  Aktywne pliki w bazie: {stats.storage.activeMediaCount} (katalog:{" "}
                  {formatBytes(stats.storage.usedBytes)}, baza:{" "}
                  {formatBytes(stats.storage.dbTrackedBytes)})
                </span>
              </div>

              <div className="hw-admin-stats-grid">
                <div className="hw-admin-stat-box">
                  <span className="hw-field-hint">Użytkownicy</span>
                  <span className="hw-admin-stat-val">{stats.usersCount}</span>
                </div>
                <div className="hw-admin-stat-box">
                  <span className="hw-field-hint">Online teraz</span>
                  <span className="hw-admin-stat-val">{stats.onlineUsersCount}</span>
                </div>
                <div className="hw-admin-stat-box">
                  <span className="hw-field-hint">Pokoje (aktywne / wszystkie)</span>
                  <span className="hw-admin-stat-val">
                    {stats.activeRoomsCount} / {stats.roomsCount}
                  </span>
                </div>
                <div className="hw-admin-stat-box">
                  <span className="hw-field-hint">yt-dlp · Serwer</span>
                  <span className="hw-admin-stat-val">
                    {stats.ytdlpVersion ?? "n/d"} · v{stats.serverVersion}
                  </span>
                </div>
              </div>
            </>
          )}

          <form
            onSubmit={(e) => void handleRotateServerPassword(e)}
            style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}
          >
            <span className="hw-field-label">Zmiana hasła rejestracji serwera</span>
            <div style={{ display: "flex", gap: 6, alignItems: "stretch" }}>
              <input
                type="password"
                className="hw-input"
                value={newServerPassword}
                onChange={(e) => setNewServerPassword(e.target.value)}
                placeholder="Nowe hasło serwera (min. 4 znaki)"
                minLength={4}
                maxLength={128}
                required
                style={{ flex: 1, minWidth: 0 }}
              />
              <TactileKey
                type="submit"
                variant="primary"
                disabled={pwSaving}
                style={{ minHeight: 28, padding: "2px 10px", whiteSpace: "nowrap" }}
              >
                {pwSaving ? "Zapisywanie..." : "Zmień hasło"}
              </TactileKey>
            </div>
            {pwError && <div className="hw-error-box">{pwError}</div>}
            {pwMessage && <div className="hw-success-box">{pwMessage}</div>}
          </form>
        </section>
      )}

      {isAdmin && (
        <section className="hw-admin-section">
          <div className="hw-admin-section-header">
            <span className="hw-silkscreen" style={{ color: "#d6dce2" }}>
              Aktualizacje klienta (Push do znajomych)
            </span>
            <TactileKey
              type="button"
              disabled={fetchingRelease || pushingUpdate}
              onClick={() => {
                retroSounds.playClick();
                void handleFetchLatestRelease();
              }}
              style={{ minHeight: 24, padding: "2px 8px", fontSize: 9 }}
            >
              {fetchingRelease
                ? "Pobieranie..."
                : "Pobierz najnowszą wersję z GitHuba"}
            </TactileKey>
          </div>

          <form
            onSubmit={(e) => void handleBroadcastUpdate(e)}
            style={{ display: "flex", flexDirection: "column", gap: 8 }}
          >
            <label className="hw-field-label">
              Wersja klienta (semver, np. 0.2.0)
              <input
                type="text"
                className="hw-input"
                value={updateVersion}
                onChange={(e) => setUpdateVersion(e.target.value)}
                placeholder="np. 0.2.0"
                required
              />
            </label>

            <label className="hw-field-label">
              Opis zmian (opcjonalnie)
              <textarea
                className="hw-input"
                value={updateNotes}
                onChange={(e) => setUpdateNotes(e.target.value)}
                placeholder="Co nowego w tej wersji..."
                maxLength={4000}
                rows={3}
                style={{ resize: "vertical", minHeight: 62 }}
              />
            </label>

            <label className="hw-check-row">
              <input
                type="checkbox"
                checked={updateMandatory}
                onChange={(e) => setUpdateMandatory(e.target.checked)}
              />
              <span>Wymagana aktualizacja (ukrywa przycisk „Później”)</span>
            </label>

            {pushError && <div className="hw-error-box">{pushError}</div>}
            {pushMessage && <div className="hw-success-box">{pushMessage}</div>}

            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <TactileKey
                type="submit"
                variant="primary"
                disabled={pushingUpdate || fetchingRelease}
                style={{ minHeight: 28, padding: "2px 10px" }}
              >
                {pushingUpdate
                  ? "Wysyłanie..."
                  : "Wyślij powiadomienie do znajomych"}
              </TactileKey>
            </div>
          </form>
        </section>
      )}

      {canModerate && activeRoom && (
        <section className="hw-admin-section">
          <div className="hw-admin-section-header">
            <span className="hw-silkscreen" style={{ color: "#d6dce2" }}>
              Zbanowani w pokoju: {activeRoom.name}
            </span>
            <TactileKey
              type="button"
              disabled={bansLoading}
              onClick={() => {
                retroSounds.playClick();
                void fetchBans();
              }}
              style={{ minHeight: 24, padding: "2px 8px", fontSize: 9 }}
            >
              {bansLoading ? "Ładowanie..." : "Odśwież bany"}
            </TactileKey>
          </div>

          {bansError && <div className="hw-error-box">{bansError}</div>}

          {bansLoading && bans.length === 0 ? (
            <span className="hw-field-hint">Ładowanie listy banów...</span>
          ) : bans.length === 0 ? (
            <span className="hw-field-hint">Brak zbanowanych użytkowników w tym pokoju.</span>
          ) : (
            <ul className="hw-admin-list">
              {bans.map((ban) => (
                <li key={ban.userId} className="hw-admin-row">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: 11.5,
                        fontWeight: 700,
                        color: "#f5a623",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {ban.username}
                    </div>
                    <div className="hw-field-hint" style={{ overflowWrap: "anywhere" }}>
                      {ban.reason ? `Powód: ${ban.reason} · ` : ""}
                      {ban.bannedByUsername
                        ? `Zbanował: ${ban.bannedByUsername} · `
                        : ""}
                      {formatDateTime(ban.createdAt)}
                    </div>
                  </div>
                  <TactileKey
                    type="button"
                    variant="primary"
                    disabled={unbanningUserId === ban.userId}
                    onClick={() => {
                      retroSounds.playClick();
                      void handleUnban(ban.userId);
                    }}
                    style={{ minHeight: 24, padding: "2px 8px", fontSize: 9, flexShrink: 0 }}
                  >
                    {unbanningUserId === ban.userId ? "Odbanowywanie..." : "Odbanuj"}
                  </TactileKey>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
