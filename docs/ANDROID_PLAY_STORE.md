# Media Share Comms — Android & Google Play Store Guide

Ten przewodnik opisuje kompilację, podpisywanie paczki `.aab` i wymagane deklaracje w Google Play Console dla `com.danrejk.mediasharecomms`.

## 1. Wymagane ustawienie serwera (CORS)

W `.env` / konfiguracji Dokku na produkcji upewnij się, że `CORS_ORIGIN` zawiera `https://localhost`:

```bash
CORS_ORIGIN=tauri://localhost,http://tauri.localhost,http://localhost:1420,https://localhost
```

*(Domyślna wartość w `apps/server/src/config/env.ts` została już zaktualizowana.)*

## 2. Budowanie lokalne (Linux / Java 17 lub Java 21)

```bash
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk  # lub java-21-openjdk (zalecane przez Capacitor 7 / CI)
export ANDROID_HOME=/opt/android-sdk
export ANDROID_SDK_ROOT=/opt/android-sdk

pnpm mobile:sync
pnpm mobile:apk   # -> apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
pnpm mobile:aab   # -> apps/mobile/android/app/build/outputs/bundle/release/app-release.aab
```

Instalacja na podłączonym telefonie:

```bash
adb install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

## 3. Klucz podpisu Google Play (Upload Keystore)

> **Nigdy nie commituj plików `.jks`, `.keystore` ani `keystore.properties`.**

Wygeneruj klucz lokalnie:

```bash
keytool -genkey -v \
  -keystore media-share-upload.jks \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -alias mediashare
```

### Podpis lokalny (`apps/mobile/android/keystore.properties`, ignorowany przez Git):

```properties
storeFile=/sciezka/do/media-share-upload.jks
storePassword=TWOJE_HASLO
keyAlias=mediashare
keyPassword=TWOJE_HASLO
```

### Podpis w GitHub Actions (`.github/workflows/release-android.yml`):

Dodaj w **Repository Settings → Secrets and variables → Actions**:
- `ANDROID_KEYSTORE_BASE64`: wynik `base64 -w0 media-share-upload.jks`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

## 4. Deklaracje w Google Play Console

### A. Uprawnienie `SYSTEM_ALERT_WINDOW` („Wyświetlanie nad innymi aplikacjami”)
- Aplikacja działa **dobrowolnie** (*opt-in*) bez tej zgody (tryb **TŁO / Zello**: powiadomienia + audio PTT).
- W Play Console wskaż, że użytkownik samodzielnie włącza funkcję „Nakładki HUD” w ustawieniach aplikacji, aby wyświetlać pływające okna czatu, głosówek, powiadomień i klipów wideo nad innymi aplikacjami, a każdą nakładkę wideo można przesuwać i zamknąć przyciskiem `×`.

### B. Foreground Service (`targetSdk = 35`)
Zadeklarowane typy:
- **`mediaPlayback`**: ciągłe odtwarzanie wiadomości głosowych i transmisji PTT na żywo w tle (styl Zello) wraz z kontrolą głośności/wyciszenia i przyciskiem wyłączenia usługi w powiadomieniu.
- **`remoteMessaging`**: utrzymywanie połączenia WebSocket pokoju w czasie rzeczywistym, aby powiadomienia i sygnały głosowe docierały natychmiast, gdy użytkownik przełączy się do innej aplikacji.

*(W sekcji wideo demonstracyjnego nagraj 20–30 sekund: włączenie radia → wyjście z aplikacji → widoczne stałe powiadomienie z przyciskami `HUD / DND / Wyłącz` → przychodząca głosówka / nakładka → ukrycie lub wyłączenie usługi.)*

### C. `RECORD_AUDIO` i `CAMERA`
Używane wyłącznie na żądanie użytkownika podczas nagrywania wiadomości głosowej, transmisji PTT lub krótkiego klipu wideo w aktywnym pokoju.

### D. App Access (konto demo dla recenzenta Google)
Google Play wymaga działających danych logowania do przetestowania aplikacji:
1. Podaj publiczny adres serwera (np. `https://media-share-comms.404fra.pl`).
2. Utwórz dedykowane konto testowe (np. `playreview`) na osobnym pokoju testowym i przekaż login + hasło w polu **App Access**.

### E. Data Safety & Polityka Prywatności (szablon)
- Klient łączy się **wyłącznie** z serwerem wskazanym przez użytkownika (self-hosted).
- Brak reklam, brak SDK analitycznych, brak sprzedaży danych.
- Dane przesyłane do wybranego serwera (szyfrowane przez HTTPS/WSS): nazwa użytkownika, hasło (hash Argon2id na serwerze), wiadomości tekstowe/głosowe oraz pliki/linki udostępnione do pokoju.
- Politykę prywatności opublikuj pod stałym adresem URL (np. na GitHub Pages lub domenie serwera) i wklej w Play Console.

## 5. Aktualizacja wersji przed kolejnym wydaniem

```bash
pnpm release:bump 0.2.0
```

Polecenie automatycznie aktualizuje wersję desktopu, serwera, `apps/mobile/package.json` oraz podbija `versionName` i `versionCode` w `apps/mobile/android/app/build.gradle`.
