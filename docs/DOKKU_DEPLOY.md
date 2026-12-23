# Dokku Deployment Runbook (`38.242.250.43`)

Serwer (`apps/server`) wdraża się automatycznie na Dokku (`0.37.7`) przez **GitHub Actions -> GHCR (`ghcr.io`) -> `dokku git:from-image`**.
VPS nie buduje obrazu Node/ffmpeg/yt-dlp — pobiera gotowy obraz z GitHub Container Registry.

- **Aplikacja Dokku:** `media-share-comms`
- **Domena docelowa:** `https://media-share-comms.404fra.pl`
- **Usługa PostgreSQL 16:** `media-share-comms-db`
- **Obraz GHCR:** `ghcr.io/<owner>/<repo>-server` (docelowo `ghcr.io/danrejk/media-share-comms-server`)
- **Healthcheck:** `GET /health` (zdefiniowany w [`app.json`](../app.json) oraz w `HEALTHCHECK` w [`apps/server/Dockerfile`](../apps/server/Dockerfile))

---

## 1. Jak działa automatyczny deploy przy release

Workflow [`.github/workflows/deploy-server.yml`](../.github/workflows/deploy-server.yml) uruchamia się w trzech przypadkach:

1. **Automatycznie po udanym wydaniu klienta** — [`.github/workflows/release-client.yml`](../.github/workflows/release-client.yml) wywołuje `deploy-server.yml` po sukcesie joba `publish-tauri` (nie dotyczy `draft: true`). Działa zarówno dla tagów `v*`, jak i dla `Actions -> Release Desktop Client -> Run workflow`.
2. **Ręczny GitHub Release (`published`)** — np. gdy wydanie utworzono bezpośrednio w UI GitHuba.
3. **Ręczne uruchomienie** — `Actions -> Deploy Server (Dokku) -> Run workflow` (opcjonalnie można podać konkretny tag/branch/SHA do re-deployu lub rollbacku).

> [!NOTE]
> Dlaczego `release-client.yml` wywołuje `deploy-server.yml` przez `workflow_call`?
> `tauri-action@v0` publikuje release z użyciem `GITHUB_TOKEN`, a zdarzenia wygenerowane przez `GITHUB_TOKEN` w GitHub Actions nie uruchamiają innych workflowów słuchających na `on: release` ani `on: push: tags`.

---

## 2. Jednorazowa konfiguracja serwera Dokku (referencja)

### A. Aplikacja i baza PostgreSQL 16

```bash
ssh dokku@38.242.250.43 apps:create media-share-comms
ssh dokku@38.242.250.43 postgres:create media-share-comms-db --image postgres --image-version 16-alpine
ssh dokku@38.242.250.43 postgres:link media-share-comms-db media-share-comms --no-restart
```

*(Dokku automatycznie ustawia `DATABASE_URL` na aplikacji.)*

### B. Trwały katalog na media (`uid/gid 1001:1001`)

Kontener działa jako nieuprzywilejowany użytkownik `appuser` (`1001:1001`). Na VPS (z `root`/`sudo`):

```bash
sudo mkdir -p /var/lib/dokku/data/storage/media-share-comms
sudo chown -R 1001:1001 /var/lib/dokku/data/storage/media-share-comms
dokku storage:mount media-share-comms /var/lib/dokku/data/storage/media-share-comms:/app/storage
```

Opcjonalnie dla `cookies.txt` (`yt-dlp`):

```bash
sudo chmod 644 /var/lib/dokku/data/storage/media-share-comms/cookies.txt
dokku storage:mount media-share-comms /var/lib/dokku/data/storage/media-share-comms/cookies.txt:/app/cookies.txt:ro
dokku config:set --no-restart media-share-comms YTDLP_COOKIES_FILE=/app/cookies.txt
```

### C. Zmienne środowiskowe (`config:set`)

```bash
ssh dokku@38.242.250.43 config:set --no-restart media-share-comms \
  NODE_ENV=production \
  HOST=0.0.0.0 \
  PORT=3000 \
  LOG_LEVEL=info \
  SERVER_JOIN_PASSWORD="<STRONG_JOIN_PASSWORD>" \
  SESSION_TTL_DAYS=30 \
  MEDIA_STORAGE_DIR=/app/storage \
  MEDIA_MAX_STORAGE_BYTES=2147483648 \
  MEDIA_RETENTION_HOURS=24 \
  CORS_ORIGIN="tauri://localhost,http://tauri.localhost,http://localhost:1420" \
  CLIENT_LATEST_VERSION="1.0.1"
```

> [!WARNING]
> **Nie ustawiaj `APP_VERSION` w `dokku config:set`.** Wersja zwracana przez `GET /health` jest wstrzykiwana podczas buildu obrazu Docker (`--build-arg APP_VERSION=...`), a ręczne ustawienie `APP_VERSION` w Dokku nadpisywałoby ją między wydaniami.

Opcjonalnie możesz dodać jednocześnie `ADMIN_USERNAME` i `ADMIN_PASSWORD` (albo pominąć obie — wtedy pierwszy zarejestrowany użytkownik dostanie rolę `admin`).

### D. Domena, porty, Nginx (upload 55 MB + timeouty) i Let's Encrypt

```bash
ssh dokku@38.242.250.43 domains:set media-share-comms media-share-comms.404fra.pl
ssh dokku@38.242.250.43 ports:set media-share-comms http:80:3000
ssh dokku@38.242.250.43 nginx:set media-share-comms client-max-body-size 55m
ssh dokku@38.242.250.43 nginx:set media-share-comms proxy-read-timeout 300s
ssh dokku@38.242.250.43 nginx:set media-share-comms proxy-send-timeout 300s
ssh dokku@38.242.250.43 proxy:build-config media-share-comms
ssh dokku@38.242.250.43 letsencrypt:enable media-share-comms
```

*(Włączenie `letsencrypt:enable` wymaga już działającego kontenera i rekordu DNS `A` `media-share-comms.404fra.pl -> 38.242.250.43`.)*

---

## 3. Klucz deploy SSH i sekrety GitHub (`Danrejk/Media-Share-Comms`)

1. Wygeneruj dedykowaną parę kluczy Ed25519 (bez hasła):
   ```bash
   ssh-keygen -t ed25519 -C "github-actions-media-share-dokku" -N "" -f ~/.ssh/dokku_media_share_deploy
   ```
2. Dodaj klucz publiczny do Dokku (jako `root`/`sudo` na VPS):
   ```bash
   cat ~/.ssh/dokku_media_share_deploy.pub | ssh root@38.242.250.43 "dokku ssh-keys:add github-actions-media-share"
   ```
3. Pobierz klucz hosta do `known_hosts`:
   ```bash
   ssh-keyscan -t ed25519,rsa 38.242.250.43
   ```
4. W GitHubie otwórz **Settings -> Secrets and variables -> Actions** i ustaw:

| Typ | Nazwa | Wartość |
| --- | --- | --- |
| Secret | `DOKKU_APP_NAME` | `media-share-comms` |
| Secret | `DOKKU_SSH_PRIVATE_KEY` | Zawartość prywatnego klucza `~/.ssh/dokku_media_share_deploy` |
| Secret | `DOKKU_SSH_HOST_KEY` | Wynik `ssh-keyscan -t ed25519,rsa 38.242.250.43` *(zalecane)* |
| Variable | `DOKKU_HEALTHCHECK_URL` | `https://media-share-comms.404fra.pl/health` *(opcjonalne, włącza końcowy smoke-check)* |

---

## 4. Pierwsza publikacja w GHCR

Po pierwszym uruchomieniu `Deploy Server (Dokku)` GitHub utworzy pakiet `media-share-comms-server` w GHCR (domyślnie może być **Private**):

- **Opcja 1 (zalecana dla publicznego repo):** otwórz *GitHub -> Packages -> `media-share-comms-server` -> Package settings -> Change visibility -> Public*.
- **Opcja 2 (pakiet prywatny):** na VPS zaloguj Dokku do GHCR z użyciem PAT (`read:packages`):
  ```bash
  ssh dokku@38.242.250.43 registry:login ghcr.io <github-username> <PAT_read_packages>
  ```

Po wykonaniu pierwszego deployu włącz certyfikat SSL (jeśli nie był jeszcze włączony):

```bash
ssh dokku@38.242.250.43 letsencrypt:enable media-share-comms
```

---

## 5. Przydatne komendy operacyjne

```bash
# Odczyt wygenerowanego hasła rejestracji (SERVER_JOIN_PASSWORD)
ssh dokku@38.242.250.43 config:get media-share-comms SERVER_JOIN_PASSWORD

# Zmiana hasła rejestracji (uwaga: po pierwszym seedzie hasło zmienia się w panelu Admin)
ssh dokku@38.242.250.43 config:set media-share-comms SERVER_JOIN_PASSWORD="<NEW_PASSWORD>"

# Logi i status healthchecków
ssh dokku@38.242.250.43 logs media-share-comms -t
ssh dokku@38.242.250.43 checks:report media-share-comms

# Szybki test /health
curl -fsS https://media-share-comms.404fra.pl/health
```
