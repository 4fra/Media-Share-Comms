# Checklista pierwszego uruchomienia (Media Share Comms v0.1)

Krótki przewodnik wdrożenia serwera, konfiguracji Cloudflare Tunnel, podpisu auto-updatera Tauri oraz testu na żywo na **Windowsie (WebView2)** i **Linuksie (KDE Wayland / WebKitGTK)**.

---

## 1. Przygotowanie `.env` i start serwera w Dockerze

1. Skopiuj plik konfiguracyjny i uzupełnij sekrety:
   ```bash
   cp .env.example .env
   ```
2. Ustaw w `.env`:
   - `POSTGRES_PASSWORD` — mocne hasło do lokalnej bazy PostgreSQL.
   - `SERVER_REGISTRATION_PASSWORD` — wspólne hasło serwera, które podasz znajomym do rejestracji kont.
   - `ADMIN_USERNAME` i `ADMIN_PASSWORD` — opcjonalne dane pierwszego konta administratora (jeśli zostawisz puste, rolę `admin` automatycznie dostanie pierwsza zarejestrowana osoba).
   - `CORS_ORIGIN` — zostaw obsługę klienta desktopowego Tauri (`http://localhost:1420,http://tauri.localhost,https://tauri.localhost`).
3. Zbuduj i uruchom kontenery PostgreSQL + serwer:
   ```bash
   docker compose up -d --build postgres server
   ```
4. Sprawdź stan zdrowia serwera:
   ```bash
   curl -fsS http://127.0.0.1:3000/health
   ```
   Oczekiwana odpowiedź to HTTP `200` ze statusem `"status": "ok"` i `"database": "connected"`.

> [!TIP]
> Po uruchomieniu zaloguj się jako admin w kliencie i sprawdź w zakładce **Admin / Diagnostyka**, czy widać wersję `yt-dlp` z roku 2026+ oraz poprawny limit dysku `2 GB`.

---

## 2. Konfiguracja Cloudflare Tunnel (Faza 1 — hosting z PC)

1. Wejdź do **Cloudflare Zero Trust -> Networks -> Tunnels** i utwórz nowy tunel typu **Cloudflared**.
2. Skopiuj wygenerowany **Tunnel Token** i wklej go do `.env` jako:
   ```dotenv
   CLOUDFLARE_TUNNEL_TOKEN=<twój_token_tunelu>
   ```
3. W panelu Cloudflare dla utworzonego tunelu dodaj **Public Hostname** (np. `mediashare.twojadomena.pl`):
   - **Type:** `HTTP`
   - **URL:** `server:3000` (wewnętrzna nazwa usługi w prywatnej sieci Dockera — bez wystawiania portu 3000 ani Postgresa na routerze).
   - **WebSockets:** domyślnie włączone w Cloudflare Tunnel (wymagane dla `/ws`).
4. Uruchom serwer razem z profilem `cloudflare`:
   ```bash
   docker compose --profile cloudflare up -d --build
   ```
5. Zweryfikuj zdalnie endpoint `https://mediashare.twojadomena.pl/health`.

---

## 3. Klucze Ed25519 do auto-updatera (`tauri.conf.json`) i CI Release

Auto-updater Tauri v2 wymaga podpisu kryptograficznego Ed25519 — bez niego workflow `.github/workflows/release-client.yml` nie podpisze paczek `.exe` / `.AppImage`.

1. Wygeneruj parę kluczy lokalnie (raz, przed pierwszym wydaniem):
   ```bash
   pnpm --filter client exec tauri signer generate -w ~/.tauri/media-share-comms.key
   ```
2. Skopiuj **klucz publiczny** (krótki ciąg base64 wydrukowany w terminalu / pliku `.pub`) i wklej go w [`apps/client/src-tauri/tauri.conf.json`](../apps/client/src-tauri/tauri.conf.json) w polu:
   ```json
   "plugins": {
     "updater": {
       "pubkey": "<WKLEJ_KLUCZ_PUBLICZNY_ED25519>",
       "endpoints": [
         "https://github.com/Danrejk/Media-Share-Comms/releases/latest/download/latest.json"
       ]
     }
   }
   ```
   Upewnij się, że URL w `endpoints` wskazuje na właściwego właściciela i nazwę repozytorium (`Danrejk/Media-Share-Comms`).
3. W ustawieniach repozytorium GitHub (**Settings -> Secrets and variables -> Actions**) dodaj dwa sekrety:
   - `TAURI_SIGNING_PRIVATE_KEY` — pełna zawartość pliku `~/.tauri/media-share-comms.key` (nigdy nie commituj tego pliku do repozytorium!).
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — hasło podane podczas generowania klucza (lub pusty ciąg, jeśli bez hasła).
4. Wypchnięcie tagu `v0.1.0` uruchomi `.github/workflows/release-client.yml`, zbuduje podpisane instalatory Windows NSIS (`.exe`) + Linux (`.AppImage`) i opublikuje `latest.json`.

---

## 4. Test na żywo na desktopie: Windows (WebView2) i Linux (KDE Wayland)

Przejdź poniższe punkty na docelowym komputerze z dwoma kontami (albo samemu z użyciem lokalnego serwera):

### Test podstawowy i tray / autostart
- [ ] Logowanie z hasłem serwera i ponowne uruchomienie aplikacji — sprawdź, czy sesja odtwarza się automatycznie bez ponownego wpisywania hasła.
- [ ] Zamknięcie głównego okna przyciskiem `X` — okno powinno schować się do zasobnika systemowego (tray), a proces pozostać aktywny.
- [ ] Dwustronna synchronizacja tray <-> okno główne: **Mute/Unmute** oraz **Nie przeszkadzać (AFK)** przełączone z traya natychmiast aktualizują dolny pasek odbiornika i odwrotnie.
- [ ] Przełączenie autostartu w dolnym pasku nie zwraca błędu (na Linuksie tworzy wpis `~/.config/autostart/`, na Windowsie klucz `Run` w rejestrze użytkownika).

### Okno `overlay` (focus + autoplay + przesuwanie)
- [ ] **Brak kradzieży fokusu (Windows + KDE Wayland):** miej aktywną grę w trybie Borderless Windowed lub otwarty edytor tekstu/komunikator i wyślij klip. Okno `overlay` musi wyskoczyć na wierzchu (`alwaysOnTop`), ale kursor i fokus klawiatury muszą pozostać w poprzedniej aplikacji.
- [ ] **Przesuwanie i rozmiar:** złap pasek górny okna `overlay`, przesuń w inne miejsce i zmień rozmiar; po schowaniu i ponownym pokazaniu przy kolejnym klipie okno powinno pojawić się w zapamiętanej pozycji (oraz wrócić do bezpiecznych granic po odpięciu drugiego monitora).
- [ ] **Autoplay z dźwiękiem:** pierwszy klip od uruchomienia aplikacji (gdy nikt jeszcze nie klikał w okno `overlay`) powinien odtworzyć wideo **z dźwiękiem** bez `NotAllowedError`.
- [ ] **Brak możliwości zamknięcia overlay:** okno `overlay` nie ma przycisku `X` i ignoruje próbę zamknięcia (`Alt+F4`).

### Funkcje QoL, moderacja i diagnostyka
- [ ] **Wklejanie ze schowka (`Ctrl+V`):** skopiuj obrazek/zrzut ekranu do schowka i wciśnij `Ctrl+V` w głównym oknie — powinien załadować się podgląd z suwakiem `3–15s`; wklejenie linku YouTube/TikTok/Reddit/Facebook powinno uzupełnić pole linku.
- [ ] **Cięcie i status `media:status`:** po wysłaniu linku widać etapy (`downloading` -> `transcoding` -> `sanitizing` -> `enqueued`) i w trakcie odtwarzania klipu działa synchronizacja czasu.
- [ ] **Kultura kolejki:** własny oczekujący klip w kolejce ma przycisk **Anuluj** (`DELETE`), a podczas odtwarzania aktywny jest przycisk **Vote-skip (`X/Y`)**.
- [ ] **Nudge (Szturchnij) i osobny suwak SFX:** kliknięcie **Szturchnij** lekko trzęsie oknem odbiorców online i gra dźwięk powiadomienia na poziomie suwaka **SFX** (niezależnym od głośności klipów); drugie kliknięcie przed upływem 30s jest zablokowane cooldownem; odbiorca w trybie **AFK** nie dostaje ani dźwięku, ani potrząśnięcia.
- [ ] **Motywy Vista Glass / Dark Aero:** przełączenie motywu w dolnym pasku natychmiast zmienia wygląd zarówno głównego okna, jak i otwartego okna `overlay`, i zapamiętuje wybór po restarcie.
- [ ] **Panel Admin / Diagnostyka:** zweryfikuj widoczność pingu (`RTT`), `Δt` (`clockOffsetMs`), wersji klienta, paska zużycia dysku (`X MB / 2 GB`), ręcznego przycisku czyszczenia oraz listy banów z przyciskiem **Odbanuj**.
