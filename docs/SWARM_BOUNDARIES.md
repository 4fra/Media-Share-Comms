# Stage 2 Swarm Boundaries & Integration Contract

This document defines strict file ownership, frozen contracts, and cross-module
integration points for the 4 parallel Stage 2 workers (`server-core`,
`media-pipeline`, `tauri-native`, `client-ui`).

Following these boundaries guarantees zero merge conflicts and zero type drift.

---

## 1. Frozen Shared Files (DO NOT MODIFY in Stage 2)

Unless explicitly coordinated by the coordinator, workers MUST treat the
following files as **read-only**:

- `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `eslint.config.mjs`
- `packages/shared/**` — single source of truth for REST schemas, WebSocket discriminated unions, constants, and URL allowlist validation
- `apps/server/src/db/schema.ts`, `apps/server/src/db/index.ts`, `apps/server/src/db/migrate.ts`, `apps/server/src/db/seed.ts`, `apps/server/drizzle/**`
- `apps/server/src/config/env.ts`, `apps/server/src/types.ts`, `apps/server/src/app.ts`, `apps/server/src/index.ts`
- `apps/server/Dockerfile`, `docker-compose.yml`, `deploy/Caddyfile`
- `apps/client/src/services/nativeBridge.ts` — interface (`NativeBridge`, `OverlayPosition`, `UpdateCheckResult`) is frozen; only `tauri-native` may replace the implementation body while keeping all exported types/signatures identical

---

## 2. Worker Ownership Matrix

| Worker | Owned Paths (Read + Write) | Primary Responsibilities |
| --- | --- | --- |
| **`server-core`** | `apps/server/src/modules/auth/**`<br>`apps/server/src/modules/rooms/**`<br>`apps/server/src/modules/ws/**` | • Auth REST API (`/api/auth/register`, `/login`, `/logout`, `/me`, `/api/admin/server-password`) using Argon2id + SHA-256 session tokens.<br>• Populate `ctx.auth.authenticateRequest` during `registerAuthModule`.<br>• Rooms & moderation REST API (`/api/rooms`, create, join, settings, skip, clear-queue, kick, ban).<br>• WebSocket hub (`GET /ws`): presence (`online`/`afk`/`offline` + MSN/GG toast flags), clock sync (`sync:ping`/`sync:pong`), FIFO room playback scheduler (`playback:prepare`, `playback:start`, `playback:skip`, `playback:clear`), listening to `ctx.events.on("media:enqueued", ...)`. |
| **`media-pipeline`** | `apps/server/src/modules/media/**` | • Upload route (`POST /api/media/upload`) validating `<= 50 MB`, magic bytes, and per-user queue limit (`MAX_QUEUE_PER_USER = 3`).<br>• SSRF-safe link preview (`POST /api/media/preview-link`) using `allowedMediaUrlSchema` + DNS private-IP rejection + `execFile("yt-dlp", ...)` (no shell).<br>• Enqueue & processing (`POST /api/media/enqueue`): `--download-sections` + `ffmpeg` transcode to universal WebM (VP8/VP9 + Opus) with `loudnorm` and `<= 60s` clamp; image/GIF EXIF stripping with `3–15s` display time.<br>• Safe media streaming (`GET /api/media/:mediaId`) & room history (`GET /api/rooms/:roomId/history`).<br>• Emit `ctx.events.emit("media:enqueued", { roomId, queueEntryId })` after DB insert.<br>• Periodic retention cleaner enforcing `24h` TTL and `2 GB` max storage quota. |
| **`tauri-native`** | `apps/client/src-tauri/**`<br>`apps/client/src/services/nativeBridge.ts` *(implementation only; preserve frozen interface)* | • System tray icon & menu (`tray.rs`: Open Lobby, Volume/Mute, AFK toggle, Check Updates, Quit).<br>• Autostart plugin integration (`--minimized` to tray on OS boot).<br>• Overlay window lifecycle (`overlay.rs`): default top-right placement, persistent saved position/size, `alwaysOnTop`, drag/resize support, strict `CloseRequested` prevention.<br>• Ed25519 signed 1-click auto-updater commands (`commands.rs`) wired into `nativeBridge.ts`. |
| **`client-ui`** | `apps/client/src/**` *(excluding `apps/client/src/services/nativeBridge.ts`)*<br>`apps/client/index.html` | • Retro **Windows Vista / 7 Frutiger Aero (MSN/GG)** UI with playful **Freddi Fish / Pajama Sam** icons, accents, and retro sound effects.<br>• Auth screens (server URL + server join password registration, auto-login).<br>• Room browser, room creation (open/password), member list with `online`/`afk` badges, moderation controls (skip, clear, settings, kick/ban).<br>• Upload & link submission with **live preview + interactive trim slider** (`<= 60s` video / `3–15s` image/GIF).<br>• Synchronized overlay player (`?window=overlay`) driven by `playback:prepare` / `playback:start` + clock offset from `sync:ping`/`sync:pong`.<br>• Local volume slider, Mute, DND/AFK toggle, bottom-right MSN/GG online toasts, and 1-click update prompt modal calling `nativeBridge`. |

---

## 3. Cross-Worker Integration Points

### A. `server-core` <-> `media-pipeline`
1. **Authentication & First Admin Rule:** `registerAuthModule` runs before `registerMediaModule` in `apps/server/src/app.ts` and assigns `ctx.auth.authenticateRequest`. `media-pipeline` calls `await ctx.auth.authenticateRequest(request)` to identify the caller and never queries `sessions` directly. If `ADMIN_USERNAME`/`ADMIN_PASSWORD` were not set during seed (so no `admin` exists yet in `users`), `POST /api/auth/register` must promote the first registered user to `role = 'admin'` inside a transaction.
2. **Processing Status & Queue Trigger:** While `media-pipeline` downloads/transcodes/sanitizes a submission, it emits live status updates (`processing` / `ready` / `failed`):
   ```ts
   ctx.events.emit("media:status", { type: "media:status", jobId, roomId, submittedByUserId, status, stage, ... });
   ```
   After inserting the processed `media_items` row and `queue_entries` row (`status = 'queued'`), it emits:
   ```ts
   ctx.events.emit("media:enqueued", { roomId, queueEntryId });
   ```
   `server-core` (`src/modules/ws`) forwards `"media:status"` to room clients and reacts to `"media:enqueued"` by broadcasting `queue:state` and starting `playback:prepare` -> `playback:start` if the room is idle.

### B. `tauri-native` <-> `client-ui`
1. `client-ui` imports ONLY `nativeBridge` and its exported types (`OverlayPosition`, `UpdateCheckResult`, `TrayActionEvent`, `OverlayCommandEvent`) from `apps/client/src/services/nativeBridge.ts`.
2. `client-ui` never imports `@tauri-apps/*` directly so it remains testable in a standard browser via `vite dev` as well as inside Tauri.
3. **Two-way Tray & Overlay Sync:** `tauri-native` implements both outbound calls (`setPresenceInTray`, `setVolumeInTray`, `sendOverlayCommand`, `showOverlay`, `hideOverlay`, autostart, updater) AND inbound listeners (`onTrayAction` for Tray -> Main UI mute/AFK/update actions; `onOverlayCommand` for Main -> Overlay `prepare`/`start`/`stop`/`set_audio`), preserving browser `BroadcastChannel` fallbacks when `isTauriRuntime()` is `false`.

### C. Shared Contract (`@media-share/shared`)
- Every REST request/response and WebSocket payload MUST be validated using the Zod schemas exported from `@media-share/shared`.
- Never redefine limit constants (`50 MB`, `60s`, `3–15s`, `3` queued items per user, `24h`, `2 GB`, allowed domains) locally; always import from `@media-share/shared`.

---

## 4. Verification Gate for Every Worker

Before reporting completion, each worker must verify:
1. `pnpm typecheck` passes with 0 errors.
2. `pnpm lint` passes with 0 errors.
3. `pnpm test` passes (including any new unit/integration tests added by that worker).
4. `tauri-native` additionally verifies `cargo check` in `apps/client/src-tauri`.
5. `client-ui` additionally verifies `pnpm --filter client build`.
