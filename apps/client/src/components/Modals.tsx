import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  MAX_VIDEO_DURATION_SEC,
  MIN_ROOM_CLIP_LIMIT_SEC,
  changeServerPasswordRequestSchema,
  createRoomRequestSchema,
  updateRoomSettingsRequestSchema,
} from "@media-share/shared";
import type {
  RoomSummary,
  UpdateRoomSettingsRequest,
} from "@media-share/shared";
import { ApiClientError, apiClient } from "../services/apiClient";
import { nativeBridge } from "../services/nativeBridge";
import type { UpdaterProgressEvent } from "../services/nativeBridge";
import { retroSounds } from "../services/retroSounds";
import { BellIcon, GearIcon, LockIcon, PajamaStarBadge } from "./RetroIcons";

/* ==========================================================================
   1. Create Room Modal
   ========================================================================== */

interface CreateRoomModalProps {
  serverBaseUrl: string;
  token: string;
  onClose: () => void;
  onCreated: (room: RoomSummary, roomPassword?: string) => void;
}

export function CreateRoomModal({
  serverBaseUrl,
  token,
  onClose,
  onCreated,
}: CreateRoomModalProps) {
  const [name, setName] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [password, setPassword] = useState("");
  const [maxClipSec, setMaxClipSec] = useState(MAX_VIDEO_DURATION_SEC);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const payload = {
      name: name.trim(),
      maxClipSec,
      password: isPrivate ? password : undefined,
    };

    const parsed = createRoomRequestSchema.safeParse(payload);
    if (!parsed.success) {
      retroSounds.playErrorBonk();
      setError(parsed.error.issues[0]?.message ?? "Sprawdź dane pokoju.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await apiClient.createRoom(serverBaseUrl, token, parsed.data);
      retroSounds.playSuccess();
      onCreated(response.room, isPrivate ? password : undefined);
    } catch (err) {
      retroSounds.playErrorBonk();
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Nie udało się utworzyć pokoju.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="aero-modal-backdrop" role="dialog" aria-modal="true" aria-label="Nowy pokój">
      <div className="aero-panel aero-modal">
        <div className="aero-titlebar">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <PajamaStarBadge size={17} />
            Utwórz nowy pokój
          </span>
          <button type="button" className="aero-btn aero-btn-xs" onClick={onClose}>
            ✕
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)}>
          <div className="aero-modal-body">
            <label className="aero-label">
              Nazwa pokoju (2–48 znaków)
              <input
                type="text"
                className="aero-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="np. Piątkowe Memy"
                minLength={2}
                maxLength={48}
                required
              />
            </label>

            <label className="aero-label">
              Maksymalna długość klipu: <strong>{maxClipSec}s</strong>
              <input
                type="range"
                min={MIN_ROOM_CLIP_LIMIT_SEC}
                max={MAX_VIDEO_DURATION_SEC}
                step={1}
                value={maxClipSec}
                onChange={(e) => setMaxClipSec(Number(e.target.value))}
                style={{ width: "100%", accentColor: "#1685d4" }}
              />
              <span className="queue-sub">
                Zakres: {MIN_ROOM_CLIP_LIMIT_SEC}s – {MAX_VIDEO_DURATION_SEC}s
              </span>
            </label>

            <label className="autostart-check">
              <input
                type="checkbox"
                checked={isPrivate}
                onChange={(e) => setIsPrivate(e.target.checked)}
              />
              <LockIcon size={14} />
              <span>Pokój chroniony hasłem</span>
            </label>

            {isPrivate && (
              <label className="aero-label">
                Hasło pokoju
                <input
                  type="password"
                  className="aero-input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Wpisz hasło pokoju"
                  minLength={1}
                  maxLength={128}
                  required
                />
              </label>
            )}

            {error && <div className="aero-alert aero-alert-error">{error}</div>}
          </div>

          <div className="aero-modal-footer">
            <button type="button" className="aero-btn" onClick={onClose} disabled={submitting}>
              Anuluj
            </button>
            <button type="submit" className="aero-btn aero-btn-green" disabled={submitting}>
              {submitting ? "Tworzenie..." : "Utwórz pokój"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ==========================================================================
   2. Join Password-Protected Room Modal
   ========================================================================== */

interface JoinPasswordModalProps {
  room: RoomSummary;
  error: string | null;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (password: string) => void;
}

export function JoinPasswordModal({
  room,
  error,
  submitting,
  onClose,
  onSubmit,
}: JoinPasswordModalProps) {
  const [password, setPassword] = useState("");

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!password.trim()) {
      return;
    }
    onSubmit(password);
  }

  return (
    <div className="aero-modal-backdrop" role="dialog" aria-modal="true" aria-label="Hasło pokoju">
      <div className="aero-panel aero-modal">
        <div className="aero-titlebar">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <LockIcon size={15} />
            Pokój chroniony hasłem
          </span>
          <button type="button" className="aero-btn aero-btn-xs" onClick={onClose}>
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="aero-modal-body">
            <p style={{ margin: 0 }}>
              Podaj hasło, aby dołączyć do pokoju <strong>{room.name}</strong>:
            </p>
            <input
              type="password"
              className="aero-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Hasło pokoju"
              autoFocus
              required
            />
            {error && <div className="aero-alert aero-alert-error">{error}</div>}
          </div>
          <div className="aero-modal-footer">
            <button type="button" className="aero-btn" onClick={onClose} disabled={submitting}>
              Anuluj
            </button>
            <button type="submit" className="aero-btn aero-btn-primary" disabled={submitting}>
              {submitting ? "Dołączanie..." : "Dołącz"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ==========================================================================
   3. Moderator Room Settings + Admin Server Password Modal
   ========================================================================== */

interface RoomSettingsModalProps {
  serverBaseUrl: string;
  token: string;
  room: RoomSummary;
  isAdmin: boolean;
  onClose: () => void;
  onRoomUpdated: (updated: RoomSummary) => void;
}

type PasswordChangeMode = "keep" | "set" | "remove";

export function RoomSettingsModal({
  serverBaseUrl,
  token,
  room,
  isAdmin,
  onClose,
  onRoomUpdated,
}: RoomSettingsModalProps) {
  const [name, setName] = useState(room.name);
  const [maxClipSec, setMaxClipSec] = useState(room.maxClipSec);
  const [passwordMode, setPasswordMode] = useState<PasswordChangeMode>("keep");
  const [roomPassword, setRoomPassword] = useState("");
  const [roomSaving, setRoomSaving] = useState(false);
  const [roomMessage, setRoomMessage] = useState<string | null>(null);
  const [roomError, setRoomError] = useState<string | null>(null);

  // Admin-only server join password section
  const [newServerPassword, setNewServerPassword] = useState("");
  const [serverPwSaving, setServerPwSaving] = useState(false);
  const [serverPwMessage, setServerPwMessage] = useState<string | null>(null);
  const [serverPwError, setServerPwError] = useState<string | null>(null);

  async function handleSaveRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRoomError(null);
    setRoomMessage(null);

    const payload: UpdateRoomSettingsRequest = {};
    const trimmedName = name.trim();
    if (trimmedName !== room.name) {
      payload.name = trimmedName;
    }
    if (maxClipSec !== room.maxClipSec) {
      payload.maxClipSec = maxClipSec;
    }
    if (passwordMode === "set") {
      payload.password = roomPassword;
    } else if (passwordMode === "remove") {
      payload.password = null;
    }

    const parsed = updateRoomSettingsRequestSchema.safeParse(payload);
    if (!parsed.success) {
      retroSounds.playErrorBonk();
      setRoomError(
        parsed.error.issues[0]?.message ?? "Wprowadź przynajmniej jedną zmianę.",
      );
      return;
    }

    setRoomSaving(true);
    try {
      const response = await apiClient.updateRoomSettings(
        serverBaseUrl,
        token,
        room.id,
        parsed.data,
      );
      retroSounds.playSuccess();
      onRoomUpdated(response.room);
      setRoomMessage("Zapisano ustawienia pokoju.");
      setPasswordMode("keep");
      setRoomPassword("");
    } catch (err) {
      retroSounds.playErrorBonk();
      setRoomError(
        err instanceof ApiClientError
          ? err.message
          : "Nie udało się zapisać ustawień pokoju.",
      );
    } finally {
      setRoomSaving(false);
    }
  }

  async function handleChangeServerPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setServerPwError(null);
    setServerPwMessage(null);

    const parsed = changeServerPasswordRequestSchema.safeParse({
      newServerPassword,
    });
    if (!parsed.success) {
      retroSounds.playErrorBonk();
      setServerPwError(
        parsed.error.issues[0]?.message ?? "Hasło musi mieć min. 4 znaki.",
      );
      return;
    }

    setServerPwSaving(true);
    try {
      await apiClient.changeServerPassword(serverBaseUrl, token, parsed.data);
      retroSounds.playSuccess();
      setNewServerPassword("");
      setServerPwMessage("Hasło dołączenia do serwera zostało zaktualizowane.");
    } catch (err) {
      retroSounds.playErrorBonk();
      setServerPwError(
        err instanceof ApiClientError
          ? err.message
          : "Nie udało się zmienić hasła serwera.",
      );
    } finally {
      setServerPwSaving(false);
    }
  }

  return (
    <div className="aero-modal-backdrop" role="dialog" aria-modal="true" aria-label="Ustawienia pokoju">
      <div className="aero-panel aero-modal">
        <div className="aero-titlebar">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <GearIcon size={16} />
            Ustawienia pokoju: {room.name}
          </span>
          <button type="button" className="aero-btn aero-btn-xs" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="aero-modal-body">
          <form onSubmit={(e) => void handleSaveRoom(e)} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <label className="aero-label">
              Nazwa pokoju
              <input
                type="text"
                className="aero-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                minLength={2}
                maxLength={48}
                disabled={room.isDefault}
                required
              />
            </label>

            <label className="aero-label">
              Maksymalna długość klipu: <strong>{maxClipSec}s</strong>
              <input
                type="range"
                min={MIN_ROOM_CLIP_LIMIT_SEC}
                max={MAX_VIDEO_DURATION_SEC}
                step={1}
                value={maxClipSec}
                onChange={(e) => setMaxClipSec(Number(e.target.value))}
                style={{ width: "100%", accentColor: "#1685d4" }}
              />
            </label>

            {!room.isDefault && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span className="aero-label">Hasło pokoju</span>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <label className="autostart-check">
                    <input
                      type="radio"
                      name="pwMode"
                      checked={passwordMode === "keep"}
                      onChange={() => setPasswordMode("keep")}
                    />
                    Bez zmian
                  </label>
                  <label className="autostart-check">
                    <input
                      type="radio"
                      name="pwMode"
                      checked={passwordMode === "set"}
                      onChange={() => setPasswordMode("set")}
                    />
                    Ustaw / zmień
                  </label>
                  {room.hasPassword && (
                    <label className="autostart-check">
                      <input
                        type="radio"
                        name="pwMode"
                        checked={passwordMode === "remove"}
                        onChange={() => setPasswordMode("remove")}
                      />
                      Usuń hasło (otwarty)
                    </label>
                  )}
                </div>

                {passwordMode === "set" && (
                  <input
                    type="password"
                    className="aero-input"
                    value={roomPassword}
                    onChange={(e) => setRoomPassword(e.target.value)}
                    placeholder="Nowe hasło pokoju"
                    minLength={1}
                    maxLength={128}
                    required
                  />
                )}
              </div>
            )}

            {roomError && <div className="aero-alert aero-alert-error">{roomError}</div>}
            {roomMessage && <div className="aero-alert aero-alert-success">{roomMessage}</div>}

            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button type="submit" className="aero-btn aero-btn-primary" disabled={roomSaving}>
                {roomSaving ? "Zapisywanie..." : "Zapisz ustawienia pokoju"}
              </button>
            </div>
          </form>

          {isAdmin && (
            <>
              <div className="settings-divider" />
              <form
                onSubmit={(e) => void handleChangeServerPassword(e)}
                style={{ display: "flex", flexDirection: "column", gap: 10 }}
              >
                <strong style={{ color: "#0d4a7c" }}>
                  Panel Administratora — Zmień hasło serwera
                </strong>
                <label className="aero-label">
                  Nowe hasło dołączenia (rejestracja nowych kont)
                  <input
                    type="password"
                    className="aero-input"
                    value={newServerPassword}
                    onChange={(e) => setNewServerPassword(e.target.value)}
                    placeholder="Min. 4 znaki"
                    minLength={4}
                    maxLength={128}
                    required
                  />
                </label>

                {serverPwError && (
                  <div className="aero-alert aero-alert-error">{serverPwError}</div>
                )}
                {serverPwMessage && (
                  <div className="aero-alert aero-alert-success">{serverPwMessage}</div>
                )}

                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <button
                    type="submit"
                    className="aero-btn aero-btn-amber"
                    disabled={serverPwSaving}
                  >
                    {serverPwSaving ? "Aktualizowanie..." : "Zmień hasło serwera"}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>

        <div className="aero-modal-footer">
          <button type="button" className="aero-btn" onClick={onClose}>
            Zamknij
          </button>
        </div>
      </div>
    </div>
  );
}

/* ==========================================================================
   4. 1-Click Update Available Modal
   ========================================================================== */

export interface PendingUpdateInfo {
  version: string;
  notes?: string;
  mandatory?: boolean;
}

interface UpdateAvailableModalProps {
  update: PendingUpdateInfo;
  onClose: () => void;
}

export function UpdateAvailableModal({
  update,
  onClose,
}: UpdateAvailableModalProps) {
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdaterProgressEvent | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!installing) {
      return;
    }
    setProgress(null);
    const unsubscribe = nativeBridge.onUpdaterProgress((event) => {
      setProgress(event);
    });
    return unsubscribe;
  }, [installing]);

  async function handleInstall() {
    setInstalling(true);
    setProgress(null);
    setError(null);
    retroSounds.playClick();
    try {
      await nativeBridge.installAvailableUpdate();
      retroSounds.playSuccess();
    } catch (err) {
      retroSounds.playErrorBonk();
      const rawMessage =
        err instanceof Error
          ? err.message
          : typeof err === "string"
            ? err
            : "";
      setError(rawMessage.trim() || "Nie udało się zainstalować aktualizacji.");
      setInstalling(false);
    }
  }

  let progressPercent: number | null = null;
  if (progress?.stage === "downloading") {
    if (progress.contentLength && progress.contentLength > 0) {
      progressPercent = Math.max(
        0,
        Math.min(
          100,
          Math.round((progress.downloadedBytes / progress.contentLength) * 100),
        ),
      );
    }
  } else if (
    progress?.stage === "installing" ||
    progress?.stage === "restarting"
  ) {
    progressPercent = 100;
  }

  let progressLabel = "Pobieranie aktualizacji...";
  if (progress?.stage === "downloading") {
    progressLabel =
      progressPercent !== null
        ? `Pobieranie aktualizacji... ${progressPercent}%`
        : "Pobieranie aktualizacji...";
  } else if (progress?.stage === "installing") {
    progressLabel = "Instalowanie...";
  } else if (progress?.stage === "restarting") {
    progressLabel = "Restartowanie...";
  }

  return (
    <div className="aero-modal-backdrop" role="dialog" aria-modal="true" aria-label="Aktualizacja aplikacji">
      <div className="aero-panel aero-modal">
        <div className="aero-titlebar">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <BellIcon size={16} />
            Aktualizacja Media Share Comms
          </span>
          {!update.mandatory && (
            <button type="button" className="aero-btn aero-btn-xs" onClick={onClose} disabled={installing}>
              ✕
            </button>
          )}
        </div>

        <div className="aero-modal-body">
          <div className="aero-alert aero-alert-info" style={{ fontWeight: 700, fontSize: 13.5 }}>
            Dostępna aktualizacja v{update.version} — kliknij OK, aby zaktualizować
          </div>

          {update.notes && (
            <div style={{ fontSize: 12, color: "var(--aero-ink)", whiteSpace: "pre-wrap" }}>
              {update.notes}
            </div>
          )}

          {installing && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div className="trim-header">
                <span>{progressLabel}</span>
                {progressPercent !== null && <span>{progressPercent}%</span>}
              </div>
              <div
                className="updater-progress-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progressPercent ?? undefined}
              >
                <div
                  className={`updater-progress-fill${progressPercent === null ? " indeterminate" : ""}`}
                  style={
                    progressPercent !== null
                      ? { width: `${progressPercent}%` }
                      : undefined
                  }
                />
              </div>
            </div>
          )}

          {!nativeBridge.isTauriRuntime() && (
            <p className="queue-sub" style={{ margin: 0 }}>
              Tryb przeglądarki: automatyczny instalator działa w aplikacji desktopowej Tauri.
            </p>
          )}

          {error && <div className="aero-alert aero-alert-error">{error}</div>}
        </div>

        <div className="aero-modal-footer">
          {!update.mandatory && (
            <button type="button" className="aero-btn" onClick={onClose} disabled={installing}>
              Później
            </button>
          )}
          <button
            type="button"
            className="aero-btn aero-btn-green"
            disabled={installing}
            onClick={() => void handleInstall()}
          >
            {installing ? progressLabel : "OK"}
          </button>
        </div>
      </div>
    </div>
  );
}
