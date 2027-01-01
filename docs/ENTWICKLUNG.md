# BibleZ – Entwicklung

Monorepo (pnpm) für die BibleZ-App (Web, iOS, Android). Das Anki-Add-on
„Bible Memorizer“ liegt in einem eigenen Repo:
[zefanja/bible-memorizer](https://github.com/zefanja/bible-memorizer). Der
Notiztyp in `packages/core/src/anki/notetype.ts` ist eine Kopie aus dessen
`src/model.py` (Version 1.5) und muss bei Änderungen dort mitgezogen werden.

```
packages/core   Logik ohne UI: Abschnitte, Stufen-Engine, FSRS, Anki-Export, SQLite-Store
apps/client     React + Vite (Web/PWA), Capacitor für iOS/Android
apps/server     Kontoserver: Personen, Gruppen, Anmeldung (Node 22 + Hono + node:sqlite)
apps/admin      Verwaltungs-Dashboard (React + Vite), vom Server unter /admin ausgeliefert
tools/          anki_verify.py – prüft Exporte mit dem echten Anki
docs/planung    Produkt-Steckbrief
```

## Loslegen

```bash
pnpm install
```

Bibeltexte erzeugen (lädt beim ersten Mal ~55 MB Quellen nach `.cache/bibles`,
prüft die SHA-256-Summen und schreibt `apps/client/public/bibles/`):

```bash
pnpm bibles
```

```bash
pnpm dev
```

Dann `http://localhost:5173/` öffnen. Die Daten liegen im Browser
(SQLite via sql.js, gespeichert in IndexedDB).

## Tests

```bash
pnpm --filter @biblez/core test
```

Kontoserver (API):

```bash
pnpm --filter @biblez/server test
```

Browser-Test (baut App und Dashboard und klickt beide in Chromium durch):

```bash
pnpm e2e
```

Alles auf einmal (Typen, Unit-Tests, Browser-Test):

```bash
pnpm check
```

GitHub Actions (`.github/workflows/test.yml`) führt bei jedem Push und Pull
Request `pnpm check` und `pnpm verify:anki` aus. Bei einem fehlgeschlagenen
Browser-Test liegen die Screenshots als Artefakt `e2e-screenshots` am Lauf.

Anki-Kompatibilität (einmalig `python3 -m venv .venv && .venv/bin/pip install anki`):

```bash
pnpm verify:anki
```

`verify:anki` erzeugt eine Beispiel-`.apkg` mit 30 Tagen simuliertem
Lernverlauf, importiert sie in eine frische Anki-Sammlung mit FSRS und
vergleicht jede Karte: Zustand, Fälligkeit, Stabilität, Schwierigkeit,
Verlauf, ausgesetzte Stufen, Duplikate bei erneutem Import.

## Konten und Verwaltung

Die App selbst braucht weiterhin kein Konto. Der Kontoserver ist die Grundlage
für den Sync der Lerndaten und für Gruppen. Konten legen Admins im Dashboard an;
optional können sich Personen selbst registrieren (mit E-Mail-Bestätigung, siehe unten).

Lokal starten (zwei Terminals):

```bash
pnpm dev:server   # API auf :3000, Datenbank in apps/server/data/biblez.db
pnpm dev:admin    # Dashboard auf http://localhost:5174/admin/ (leitet /api an :3000 weiter)
```

Beim ersten Start einer leeren Datenbank legt der Server das Konto `admin` an
und schreibt den **Einrichtungscode** ins Log. Unter „Ich habe einen
Einrichtungscode“ wählt man damit das eigene Passwort.

Ablauf und Modell:

- **Person anlegen** (Admins; Gruppenadmins nur Mitglieder ihrer Gruppen): Name,
  Benutzername, E-Mail (optional), Rolle (Mitglied/Gruppenadmin/Admin), Gruppen, Notiz. Bei Minderjährigen (unter 16) muss die
  Einwilligung der Eltern bestätigt werden (Steckbrief §13).
- Der Server erzeugt einen **Einrichtungscode** (12 Zeichen, 14 Tage gültig,
  einmal nutzbar, nur als SHA-256 gespeichert). Der Admin gibt ihn weiter
  (kopieren oder als Zugangskarte drucken) und sieht das Passwort nie.
- **Zugang zurücksetzen** erzeugt einen neuen Code, löscht das Passwort und meldet
  alle Geräte ab. **Deaktivieren** sperrt die Anmeldung, die Daten bleiben.
- **Gruppen** mit Rollen *Leitung* / *Mitglied*. Leitungen sehen ihre Gruppen
  (nur lesend), Admins verwalten alles.
- **Gruppenadmin** (Kontorolle): verwaltet die Gruppen, in denen er Leitung ist –
  Gruppe umbenennen, Mitglieder aufnehmen/entfernen, Personen anlegen,
  bearbeiten, Zugang zurücksetzen, deaktivieren; löschen nur, wenn die Person in
  keiner fremden Gruppe ist. Sieht nur Personen seiner Gruppen, keine Übersicht,
  kein Protokoll; Admins und andere Gruppenadmins bleiben unberührt.
- **Zuletzt aktiv** (jede Anfrage mit Sitzung, minutengenau) und **Speicher**
  (Lerndaten in `sync_row`, ungefähre Bytes) stehen in Personenliste, Personenseite,
  Gruppenmitgliedern (nur für Verwaltende) und als Summe in der Übersicht.
- Schutz: Der letzte aktive Admin kann nicht entfernt werden, niemand kann sich
  selbst sperren, löschen oder die eigene Rolle ändern.
- **Protokoll**: Jede Änderung wird mit Person und Zeitpunkt festgehalten.
- **Selbstregistrierung** (optional, `BIBLEZ_SIGNUP=on` + SMTP, siehe DEPLOY.md):
  `POST /api/auth/signup` legt ein Mitglied mit Status **unbestätigt** an
  (`user.signup = 'pending'`) und mailt einen Link `/admin/#/confirm?token=…`
  (48 Stunden, mehrmals zu öffnen). Von dort geht es zur Anmeldung in der Web-App
  (`/#/account/here/<name>`) oder, wenn installiert, in der App: `biblez://open?user=…&server=…`
  (`apps/admin/src/openApp.ts`, `apps/client/src/deepLink.ts`). Android fällt von selbst auf die
  Web-App zurück; auf iPhone/iPad gibt es dafür einen zweiten Knopf. Das Dashboard schickt das Token an `POST /api/auth/confirm`; erst
  danach klappt die Anmeldung (`emailNotConfirmed` vorher, `POST /api/auth/resend`
  mit Passwort für eine neue Mail). Unbestätigte Registrierungen werden beim
  nächsten Sign-up nach 48 Stunden gelöscht. Pflicht: „mindestens 16“ (`adult`).
  Eine schon benutzte Adresse bekommt eine Hinweis-Mail statt eines Fehlers.
- **Grenzen gegen Missbrauch** (`apps/server/src/limits.ts`, Werte in DEPLOY.md): `Throttle`
  pro IP (`ipKey`, IPv6 als `/64`), pro Empfänger (`tooManyMails`) und für den ganzen Prozess
  (`signupBusy`, ein `signupTotal` für alle Gemeinden). Das Feld `subject` ist eine Falle für
  Bots: ausgefüllt → normale Antwort, aber kein Konto. Volles Konto: `storageFull` (`sync.ts`).
- **Passwort vergessen** (sobald SMTP eingerichtet ist): `POST /api/auth/forgot`
  (Benutzername oder Adresse, Antwort immer gleich) mailt `/admin/#/reset?token=…`
  (2 Stunden, einmal); `POST /api/auth/reset` setzt das Passwort, bestätigt die
  Adresse, meldet alle Geräte ab und startet eine neue Sitzung.
- **Einladungs-Mails** (sobald SMTP eingerichtet ist): `POST /api/admin/users` und
  `POST /api/admin/users/:id/reset` mit `invite: true` (und `lang`) mailen den
  Einrichtungscode mit dem Link `/admin/#/setup?user=…&code=…` (füllt beides aus).
  `setup_code.sent_to` merkt sich die Adresse; wer sich mit diesem Code einrichtet,
  hat sie bestätigt (`email_verified_at`). Ohne Adresse `emailRequired`, ohne SMTP
  `mailDisabled`. Die Antwort enthält den Code trotzdem (`invitedTo` = Adresse).
- Links per E-Mail: Token nur als SHA-256 in `email_token`, mit der Adresse, an die
  er ging (ändert ein Admin die Adresse, gilt er nicht mehr). `GET /api/health`
  meldet `signup`, `passwordReset` und `privacyUrl`; App und Dashboard zeigen die
  Knöpfe nur dann. Lokal: `BIBLEZ_SMTP_URL=log BIBLEZ_PUBLIC_URL=http://localhost:5174
  BIBLEZ_SIGNUP=on pnpm dev:server` schreibt die Mails ins Terminal.

- **Konto selbst löschen:** `POST /api/auth/delete-account` mit Benutzername + Passwort
  (ohne Sitzung, gedrosselt wie die Anmeldung) löscht das Konto samt Sync-Daten
  (`ON DELETE CASCADE`), Protokoll `user.deleteSelf`; nie den letzten aktiven Admin
  (`lastAdmin`), auch für deaktivierte Konten. In der App: Einstellungen → Konto →
  „Konto löschen“ (Daten bleiben auf dem Gerät). Im Browser: `/delete-account` (auch
  `/konto-loeschen`) → `/admin/#/delete-account`; das ist die Adresse für Google Play
  (*App-Inhalte → Datensicherheit → Kontolöschung*): `https://app.biblez.de/delete-account`.
  Auf dem Hauptserver mit mehreren Gemeinden (`churchUrl` in `GET /api/health`) führt die
  Seite zuerst zur Adresse der Gemeinde.

- **Einstellungen** (Admins, *Einstellungen* im Dashboard): Name der Gemeinde,
  Selbstregistrierung, Datenschutz-Link; Tabelle `setting` (Migration 6). Ohne Eintrag
  gelten die Umgebungsvariablen (`BIBLEZ_SIGNUP`, `BIBLEZ_PRIVACY_URL`). `BIBLEZ_TERMS_URL` (nur Umgebung, für alle Gemeinden gleich) nennt die Nutzungsbedingungen: `POST /api/auth/signup` verlangt dann `terms: true` (`termsRequired`), App und Dashboard verbinden sie mit dem Altershäkchen und zeigen beim Einrichten einen Hinweis. `GET /api/health`
  liefert `name` und `tenant`.
- **Impulse für den Tag** (`apps/server/src/impulses.ts`, Tabelle `impulse`, Migration 7):
  Admins verwalten sie unter *Impulse* im Dashboard (`/api/admin/impulses`, CRUD). Die App
  holt sie nur mit Konto: `GET /api/impulses?v=<Version>` → `{ version, impulses }`, ohne
  `impulses`, wenn die Version gleich ist (jede Änderung erhöht `impulses_version` in
  `setting`). In der App: `apps/client/src/impulses.ts` (Auswahl des Tages, jeden dritten
  Tag einer der Gemeinde), gespeichert unter dem `meta`-Schlüssel `impulses` (nicht im
  Backup, nicht im Sync), gelöscht beim Abmelden. Die mitgelieferten stehen in
  `screens/Today.tsx` (`IMPULSES`) mit Texten in `i18n-strings.ts`.
- **Mehrere Gemeinden** (`apps/server/src/tenants.ts`): Mit `BIBLEZ_TENANTS_DIR` und
  `BIBLEZ_TENANT_URL=https://{tenant}.biblez.de` wählt der Host einer API-Anfrage die
  Datenbank `<dir>/<tenant>.db`; dahinter läuft für jede Gemeinde ein ganz normales
  `createApp()`. Dashboard und Web-App sind für alle dieselben Dateien. Andere Hosts gehen an
  die Hauptdatenbank (`BIBLEZ_DB`). Gemeinden entstehen nur per `cli.js create-tenant`; ein
  unbekannter Gemeinde-Host bekommt `unknownTenant` (404). Sitzungen, Benutzernamen,
  Rate-Limits und Mail-Links gelten pro Gemeinde. Lokal ausprobieren:
  `BIBLEZ_TENANTS_DIR=data/tenants BIBLEZ_TENANT_URL='http://{tenant}.localhost:3000'`
  (Chromium löst `*.localhost` lokal auf); E2E: `apps/admin/e2e/tenants.mjs`.

Technik:

- Passwörter mit scrypt; Sitzungen als zufälliges Token im Cookie
  (`HttpOnly`, `SameSite=Strict`, `Secure` hinter HTTPS), 30 Tage, gespeichert
  nur als SHA-256. Dasselbe Token geht als `Authorization: Bearer`, für die
  App-Anmeldung später.
- Schreibende Anfragen nur als JSON vom eigenen Origin (CSRF-Schutz);
  fehlgeschlagene Anmeldungen werden gebremst (10 pro 15 Minuten).
- Fehler kommen als stabiler Code (`{ "error": "usernameTaken" }`), das
  Dashboard übersetzt sie (`apps/admin/src/i18n.ts`, DE/EN).
- Schema-Migrationen in `apps/server/src/db.ts` (`PRAGMA user_version`); nur
  neue anhängen, nie eine ausgelieferte ändern.
- Notfall-Befehle (z. B. alle Admins ausgesperrt):

  ```bash
  pnpm --filter @biblez/server cli list
  pnpm --filter @biblez/server cli reset <benutzername>
  pnpm --filter @biblez/server cli create-admin <benutzername> [anzeigename]
  ```

### Anmeldung in der App

Die App funktioniert ohne Konto. Unter **Einstellungen → Konto** kann man sich
optional anmelden; das Konto ist für den Sync der Lerndaten und spätere
Gemeinde-Funktionen da.

- Code: `apps/client/src/account.ts` (API-Aufrufe), `screens/Account.tsx`
  (Karte in den Einstellungen, Anmelde-Bildschirm `#/account`). Zustand in
  `AppState.account`, gespeichert in der `meta`-Tabelle (Schlüssel `account`),
  **nicht** im Backup – das Token bleibt auf dem Gerät.
- Die App meldet sich mit `client: "app"` an und bekommt das Token im JSON
  (kein Cookie); danach `Authorization: Bearer`. Auch Einrichten mit Code geht
  direkt in der App.
- Server-Adresse: Standard ist immer `https://app.biblez.de` (`DEFAULT_SERVER` in
  `apps/client/src/account.ts`; zur Build-Zeit mit `VITE_BIBLEZ_SERVER` änderbar).
  Unter „Eigenen Server eintragen“ gibt man einen anderen ein. Server und
  Benutzername bleiben nach dem Abmelden gespeichert.
- Beim Start und wenn die App wieder sichtbar wird (höchstens alle 6 Stunden)
  prüft sie die Sitzung im Hintergrund. Offline ändert sich nichts. Hat der
  Server die Sitzung beendet (Zugang zurückgesetzt, Konto deaktiviert), ist man
  abgemeldet und sieht einen Hinweis; die Lerndaten bleiben.
- Native Apps haben einen anderen Origin (`https://localhost` auf Android,
  `capacitor://localhost` auf iOS). Der Server erlaubt diese per CORS, nur mit
  Bearer-Token; Cookies anderer Origins ignoriert er. Weitere Origins:
  `BIBLEZ_APP_ORIGINS` (kommagetrennt). Für die nativen Apps muss der Server
  über **HTTPS** erreichbar sein.
- Lokal: `pnpm dev:server` und `pnpm dev` – Vite leitet `/api` an :3000 weiter.

### Sync der Lerndaten

Angemeldet gleicht die App ihre Lerndaten mit dem Server ab. Ziel: **so wenig
Daten wie möglich**, nur Änderungen.

- **Was:** Tabellen `collection`, `segment`, `card`, `review`, `review_undo`,
  `similar_pair`, `anki_notetype` und die Lerneinstellungen (`meta.settings`).
  Nicht: Oberfläche (`meta.ui`), Konto, Erinnerungen.
- **Änderungen merken** (`packages/core/src/sync.ts`): SQLite-Trigger schreiben
  nur *welche* Zeile sich geändert hat in `sync_outbox` (Tabelle + id; mehrere
  Änderungen einer Zeile ergeben einen Eintrag). Beim Senden werden die aktuellen
  Werte gelesen. Ohne Konto sind die Trigger aus (Meta-Schlüssel `sync_on` fehlt).
  Nach dem Abmelden merken sie weiter, damit erneutes Anmelden mit demselben Konto
  nur die Änderungen schickt.
- **Format:** Zeilen als Wert-Arrays in fester Spaltenreihenfolge (`SYNC_TABLES`),
  ohne Feldnamen. Spalten nur **hinten anhängen**, Tabellen nie umbenennen.
  Ab 2 KB geht der Body gzip-komprimiert, die Antwort ebenso.
- **Sammlung löschen** schickt einen einzigen Grabstein für die Sammlung; ihre
  Abschnitte, Karten und Wiederholungen werden „leise“ gelöscht (`quietly()`), der
  Server und die anderen Geräte löschen sie mit (Feld `s` = Sammlung).
- **Abholen** per Cursor (Folgenummer des Servers): nur Zeilen, die sich seither
  geändert haben, ohne die eben selbst gesendeten. Ein neues Gerät (Cursor 0)
  bekommt nur den aktuellen Stand, keine Grabsteine. Seitenweise (2000 hoch,
  5000 runter); Zeilen, deren Sammlung noch fehlt, parken in `sync_inbox`.
- **Konflikte:** Wiederholungen und Rücknahmen werden nur angehängt (kein
  Konflikt); sonst gewinnt die neueste Änderung (`m`, Zeitpunkt der Änderung).
  Lokale Änderungen, die noch nicht gesendet sind, überschreibt ein Abgleich nicht.
- **Erste Anmeldung:** Server leer → alles hochladen; Gerät leer → herunterladen;
  beide haben Daten → die Person wählt „Beides behalten“ oder „Nur die Daten aus
  dem Konto“ (ersetzt die Verse auf dem Gerät).
- **Wann** (`apps/client/src/sync.ts`): beim Start, 4 Sekunden nach einer
  Änderung (nur wenn etwas wartet), beim Verlassen der App, beim Zurückkehren
  (höchstens einmal pro Minute), wenn das Netz wiederkommt, und per „Jetzt abgleichen“.
- **Server** (`apps/server/src/sync.ts`): Tabelle `sync_row` (pro Person eine Zeile
  je Datensatz, Inhalt undurchsichtig als JSON). `POST /api/sync`
  `{ v, cursor, changes }` → `{ cursor, changes, more }`; `GET /api/sync` →
  `{ rows, collections, lastChangeAt }`. Kennt ein Gerät einen höheren Cursor als
  der Server (Sicherung zurückgespielt), antwortet er `syncReset` und das Gerät
  lädt alles neu hoch.

Tests: `pnpm --filter @biblez/server test` (API und Sync mit Vitest),
`packages/core/test/sync.test.ts` (zwei Geräte gegen einen Test-Server),
`pnpm --filter @biblez/client e2e:account` (App-Anmeldung über Origin-Grenzen und
Sync zwischen zwei Browsern, braucht gebaute App und gebauten Server) und `pnpm e2e:admin` (baut Server und Dashboard, klickt das Dashboard in Chromium
durch). Beides läuft in `pnpm check`.

## Docker / Portainer

`Dockerfile` (Node-Build → nginx; Target `server` für den Kontoserver),
`docker/nginx.conf` (leitet `/api` und `/admin` an den Server weiter),
`docker-compose.yml` (beide Container, Volume für die Kontodaten).
Anleitung für Portainer mit automatischen Updates aus dem Repository:
[DEPLOY.md](DEPLOY.md).

## Android

Das native Projekt liegt in `apps/client/android/` (Capacitor 8, minSdk 24,
targetSdk 36 = Android 16, App-ID `de.biblez.app`). Google Play verlangt seit
31.08.2026 targetSdk 36; die nächste Stufe (37) kommt mit Capacitor 9.
Voraussetzungen: JDK 21 und das Android SDK (Plattform 36, Build-Tools 36) – in der Cloud-Umgebung
„BibleZ" installiert das Setup-Skript beides nach `/opt/android-sdk`.

Debug-APK bauen (Web-Build → `cap sync` → Gradle):

```bash
pnpm android:apk
```

Ergebnis: `apps/client/android/app/build/outputs/apk/debug/app-debug.apk`
(≈14 MB, mit Debug-Schlüssel signiert, alle fünf Bibelübersetzungen enthalten).

### Release (signiert)

Einmalig auf **deinem eigenen Rechner** den Signaturschlüssel erzeugen. Das
Skript fragt ein Passwort ab, legt `~/.biblez/biblez-upload.jks` an und
schreibt `apps/client/android/keystore.properties` (git-ignoriert):

```bash
pnpm android:keystore
```

Danach App Bundle (Google Play) und APK (direkte Installation) bauen:

```bash
pnpm android:release
```

Ergebnis in `dist-android/`: `BibleZ-<version>.aab` und `.apk`; das Skript
zeigt Zertifikat und SHA-256 der Signatur. Ohne Schlüssel entsteht ein
unsignierter Build mit Warnung.

- `.jks` und Passwort sicher aufbewahren (Passwortmanager) – **nie** ins Repo.
  Schlüsselverwaltung und Veröffentlichung beschreiben die privaten
  Release-Notizen des Maintainers, nicht dieses Repo.
- Für eine Build-Pipeline statt der Datei Umgebungsvariablen setzen:
  `BIBLEZ_KEYSTORE_FILE`, `BIBLEZ_KEYSTORE_PASSWORD`, `BIBLEZ_KEY_ALIAS`,
  `BIBLEZ_KEY_PASSWORD`; optional `BIBLEZ_VERSION_CODE`.
- Version: `version` und `versionCode` in der Root-`package.json`, immer zusammen ändern
  (1.2.3 → versionCode 10203; Gradle bricht ab, wenn beide nicht zusammenpassen). Für
  jede Version eine Änderungsnotiz `fastlane/metadata/android/{de-DE,en-US}/changelogs/<versionCode>.txt`.

### Teilen

Anki-Export und Backup öffnen in der App das System-Teilen-Menü
(`@capacitor/share`, Datei im App-Cache über `@capacitor/filesystem`) – von
dort direkt an AnkiDroid, Drive, Mail … Im mobilen Browser wird die Web
Share API genutzt, am Desktop heruntergeladen (`apps/client/src/share.ts`).

### Speicher

| Plattform | Datenbank | Code |
|-----------|-----------|------|
| Android/iOS | natives SQLite (`@capacitor-community/sqlite`), Datei im privaten App-Speicher | `capacitorSqliteDriver` |
| Web | SQLite via sql.js im Speicher, nach jeder Änderung in IndexedDB | `sqlJsDriver` |

Beide hinter der asynchronen `SqlDriver`-Schnittstelle (`packages/core/src/store.ts`);
mehrere Schreibvorgänge laufen gebündelt in **einer** Transaktion (`batch`), z. B.
Wiederholung + Stufenwechsel oder eine ganze neue Sammlung (ein Bridge-Aufruf).
Daten aus einer früheren App-Version (IndexedDB im WebView) werden beim
ersten Start einmalig in die native Datenbank übernommen.

**Profile** (mehrere Personen auf einem Gerät, `apps/client/src/profiles.ts`): Jedes
Profil hat eine **eigene Datenbank** (nativ `biblez` für das erste Profil „main“,
`biblezp<n>` für weitere; im Web je ein IndexedDB-Eintrag). Sammlungen, Lernstand,
Einstellungen, Erinnerung und Konto bleiben so getrennt, das Datenmodell bleibt
gleich. Nur die Profilliste liegt außerhalb (nativ `biblezprofiles`, im Web
`profiles.json`). Mit mehr als einem Profil fragt die App beim Start „Wer lernt?“;
ein Wechsel lädt die App mit dem anderen Profil neu (`sessionStorage` merkt sich
die Wahl für den laufenden Start). Die Freischaltung (iOS) gilt für das Gerät.

Die Biometrie-Berechtigungen des SQLite-Plugins werden im Manifest entfernt
(`tools:node="remove"`), weil BibleZ keine verschlüsselte Datenbank nutzt.

### Erinnerungen

Lokale Benachrichtigungen (`@capacitor/local-notifications`), nur in der App.
`planReminders()` (core) plant die nächsten 7 Tage einzeln zur gewählten
Uhrzeit, jeweils mit dem, was an dem Tag ansteht – Tage ohne Fälliges bleiben
still. Nach jeder Änderung (Wiederholung, neue Sammlung, Einstellungen) wird
neu geplant (`apps/client/src/reminders.ts`). Kanal „Tägliche Erinnerung“,
Statusleisten-Icon `ic_stat_biblez` (aus `design/icon/icon-notification.svg`).
Pro Profil eigene Erinnerung: Benachrichtigungs-IDs `7100 + Slot·100 + Tag`, mit
mehreren Profilen steht der Name im Titel. Die Erinnerungen der anderen Profile
werden bei jedem Start aus deren Datenbanken neu geplant; Antippen öffnet die App
mit dem Profil der Erinnerung.

## Große Bildschirme

Eine Oberfläche für alle Breiten, gesteuert über Media Queries in
`apps/client/src/styles.css` (Abschnitt „navigation“):

| Breite | Navigation | Inhalt |
|--------|------------|--------|
| bis 719 px | Tab-Leiste unten (nur auf den vier Hauptseiten) | eine Spalte, wie bisher |
| 720–1099 px | schmale Leiste links, auf allen Seiten außer Lernen und Einstieg | bis 760 px breit, Verse in 2 Spalten |
| ab 1100 px | Seitenleiste mit Logo, Sammlungen (mit „fällig“) und „Vers hinzufügen“ | Heute zweispaltig, Verse in 3 Spalten, Fortschritt mit 4 Kennzahlen nebeneinander |

Die Seitenleiste ist die Liste der Sammlungen: ein Klick öffnet die Sammlung
rechts daneben (`Nav` in `App.tsx`, rendert die Sammlungen nur ab 1100 px).
Lernen ist ein Fokusmodus ohne Navigation; die Karte steht in der Mitte,
Tastatur: Leertaste/Enter aufdecken, 1 Nochmal, 2 Gut, Strg+Z rückgängig,
Esc beenden (Hinweise nur bei Maus und Tastatur sichtbar).

## Fortschritt

Der Tab „Fortschritt“ (`apps/client/src/screens/Progress.tsx`) zeigt den
Rückblick: Heatmap der Lerntage (53 Wochen), sichere Verse am Ende jedes
Monats, erledigte fällige Tage, Wiederholungen samt Lernzeit und den Anteil
„Gut“. Alles wird aus dem Wiederholungsprotokoll abgeleitet
(`progressHistory()` in `packages/core/src/progress.ts`, per `replay()`),
es wird nichts zusätzlich gespeichert.

| Tag in der Heatmap | Bedeutung |
|--------------------|-----------|
| Farbstufe 1–4 | Wiederholungen an dem Tag (1–9, 10–24, 25–49, ab 50) |
| umrandet | nichts fällig – keine Lücke |
| grau | etwas war fällig und blieb offen |

Ein Tag gilt als erledigt, wenn am Ende des Lerntags nichts Fälliges übrig
war; neue Abschnitte zählen nicht als fällig.

## Abschnitte nachträglich teilen

Sammlung → „Abschnitte teilen“ (`splitSegment` in `packages/core/src/engine.ts`): Der
erste Teil behält Zeile, Karten, Verlauf und Anki-IDs, nur sein Text wird kürzer. Der
zweite Teil ist ein neuer Abschnitt (neue Anki-Notiz) auf derselben Stufe: niedrigere
Stufen ruhen, die aktuelle beginnt als neue Karte, höhere bleiben gesperrt. Spätere
Abschnitte rücken eine Position weiter; die Buchstaben des Verses werden neu vergeben,
wenn sie a, b, c … lauten (Importe können allen Abschnitten dieselbe Versnummer geben).
Teilungen auf dem Bildschirm lassen sich zurücknehmen (`undoSplit`, die letzte zuerst),
solange der neue Abschnitt keinen Verlauf und keine ähnliche Stelle hat; die Löschungen
gehen an den Sync, weil der Server Kind-Zeilen nur mit ihrer Sammlung löscht. Sonst gibt
es kein Verbinden: Es würde den Verlauf eines Abschnitts wegwerfen. Gleiche
Positionen (zwei Geräte teilen gleichzeitig) sortiert `segmentsOf` nach id; das nächste
Teilen nummeriert die Sammlung wieder lückenlos.

## Import aus Anki

Einstellungen → „Aus Anki importieren“ liest ein Anki-Stapelpaket (`.apkg`, auch
`.colpkg`) mit Karten aus dem Add-on „Bible Memorizer“ **samt Lernverlauf**
(`packages/core/src/anki/import.ts`). Beide Paketformate werden gelesen:
`collection.anki21b` (aktuell, zstd, Schema 18) und `collection.anki21`/`.anki2`
(„ältere Anki-Versionen unterstützen“, Schema 11).

| Anki | BibleZ |
|------|--------|
| Notiztyp mit den Add-on-Feldern (auch umbenannt) | erkannt; andere Notiztypen werden ignoriert |
| Feld `title` | eine Sammlung pro Titel, Reihenfolge nach Feld `id` |
| Notiz-ID, GUID, Karten-IDs, **Notiztyp-ID** | übernommen – ein späterer Export aktualisiert dieselben Notizen in Anki |
| Card 1 / 2 / 4 | Stufe 1 / 2 / 3; Card 3 (Tabelle) entfällt |
| revlog | Nochmal → Nochmal; Schwer/Gut/Einfach → Gut; „Zurücksetzen“ verwirft den Verlauf davor |
| alle Stufen gleichzeitig | höchste schon gelernte Stufe aktiv, niedrigere ruhen |
| FSRS-Parameter + Retentionsziel des Presets der Karten | werden zu den Einstellungen `fsrsParams`/`desiredRetention` (FSRS-4.5/5 → 6 umgerechnet) |

Der Lernstand wird aus dem Verlauf mit BibleZ' FSRS neu berechnet (nicht aus
Ankis gespeicherten Werten) – mit den eigenen Parametern aus Anki, falls das
Preset welche hat. Fehlen sie in der Datei, obwohl die Karten mit eigenen
Parametern geplant wurden (Decay ≠ Standard in `cards.data`), weist der Dialog
darauf hin; man kann sie unter Einstellungen → FSRS-Parameter einfügen. Der
Export schreibt eigene Parameter in ein Preset „BibleZ“ (Anki behält beim
Import ein vorhandenes „Default“-Preset). Schon vorhandene Notizen (gleiche
GUID) werden übersprungen.

Testdaten: `tools/make-anki-fixtures.py` erzeugt mit dem echten Anki und dem
Original-Notiztyp/-Notizgenerator des Add-ons zwei Exporte
(`packages/core/test/fixtures/`). `pnpm verify:anki` prüft zusätzlich den
Rundweg Anki → BibleZ → Anki (keine neuen Notizen, kein zweiter Notiztyp,
keine Konflikte).

Einfache Verskarten (Vorder-/Rückseite mit Stelle und Vers, z. B. „Basic“,
„Basic (and reversed card)“ oder ein deutscher Notiztyp „Einfach“) wandelt der
Import in Abschnitte um (Steckbrief 4.7). Ihre Testdaten erzeugt
`.venv/bin/python tools/make-anki-simple-fixture.py`
(`anki-simple-*.apkg` und `anki-simple-expected.json`). `pnpm verify:anki`
prüft außerdem, dass echtes Anki den Notiztyp „BibleZ Stelle“ übernimmt.
Dasselbe Skript legt auch Notizen mit einem älteren Bible-Memorizer-Notiztyp
(andere Feld- und Vorlagenreihenfolge) und LPCG-Gedichtnotizen an; der Test
prüft, dass der Export das Layout des Nutzers unverändert schreibt.

## App-Icon

Motiv „Spross im Herzen“ (Ps 119,11 + Lk 8,11). Master-Grafiken in
`design/icon/`:

| Datei | Zweck |
|-------|-------|
| `icon-full.svg` | iOS, Play Store, PWA, alte Android-Launcher – Herz so groß wie möglich |
| `icon-foreground.svg` | Android adaptive Icon (108 dp, Herz im 66-dp-Sicherheitskreis) |
| `icon-monochrome.svg` | Android 13+ Themed Icon |
| `icon-maskable.svg` | PWA maskable (80-%-Sicherheitskreis) |
| `favicon.svg` | Browser-Tab, abgerundete Kachel, Startbildschirm |

Nach einer Änderung alle PNGs neu erzeugen (Android-Launcher, Splash, Web,
Store-Grafiken in `design/icon/out/`):

```bash
pnpm icons
```

**Startbildschirm:** überall gleich – `favicon.svg` mit 96 dp/pt mittig auf der
Grundfarbe (hell `#F6F5F1`, dunkel `#141917`). Web-App und Verwaltung bekommen ihn
über das Vite-Plugin `tools/vite-splash.mjs` direkt ins `index.html` (pulsiert, bis
die Daten geladen sind; `hideSplash()` blendet ihn aus). Android
(`values(-night)/splash.xml`, `drawable/splash_icon.xml`, `MainActivity` hält ihn,
bis die Seite geladen ist) und iOS (`LaunchScreen.storyboard`,
`SplashBackground.colorset`) zeigen dasselbe Bild statisch, so dass der Übergang
nicht springt. Farben bei Änderungen an allen drei Stellen nachziehen.

## iOS

Das native Projekt liegt in `apps/client/ios/` (Capacitor 8, CocoaPods, iOS 15+,
App-ID `de.biblez.app`). Bauen braucht macOS mit Xcode – ohne eigenen Mac
übernimmt das GitHub Actions (siehe unten). Mit Mac:

```bash
pnpm --filter @biblez/client build
cd apps/client && npx cap sync ios && npx cap open ios
```

App-Icon und Startbildschirm erzeugt `pnpm icons` mit (`Assets.xcassets`).

### iOS: Testzeit und Vollversion

Nur die iOS-App kostet etwas (Steckbrief E27): kostenloser Download, **14 Tage
Testzeit** (selbst gestartet, Kauf für 0 €), danach einmaliger In-App-Kauf „Vollversion“ (nicht verbrauchbar,
Produkt-ID `de.biblez.app.full`). Android und Web bleiben kostenlos und rufen
nichts davon auf. Kein eigener Server, kein RevenueCat – nur StoreKit 2.

| Teil | Datei |
|------|-------|
| Entscheidung (gesperrt?, Tage übrig) | `packages/core/src/unlock.ts` → `unlockState()`, Tests in `test/unlock.test.ts` |
| StoreKit (nativ) | `apps/client/ios/App/App/UnlockPlugin.swift` (lokales Capacitor-Plugin `Unlock`) |
| Registrierung | `BibleZViewController.swift` (`capacitorDidLoad` → `registerPluginInstance`), `Main.storyboard` nutzt diese Klasse |
| Web-Brücke | `apps/client/src/unlock.ts` (Web/Android: immer frei, kein Plugin-Aufruf) |
| Bezahl-Bildschirm | `apps/client/src/screens/Unlock.tsx` (`#/unlock`), Hinweis auf Heute, Zeile in den Einstellungen |

Regeln:

- **Testbeginn**: Der Nutzer startet die Testzeit selbst. Das ist ein nicht verbrauchbarer
  In-App-Kauf für 0 € (`de.biblez.app.trial14`, „14-day Trial“, Richtlinie 3.1.1); es zählt das
  von Apple signierte `originalPurchaseDate`. Er hängt an der Apple-ID: Neuinstallation oder ein
  zweites Gerät starten keine neue Testzeit. Vorher sind die `LOCKED_ROUTES` gesperrt und
  zeigen den Startknopf. Kann der App Store die Testzeit nicht starten (Fehler, nicht Abbruch),
  bleibt die App bis zum nächsten Start offen.
- **Kauf**: `Transaction.currentEntitlements`, nur verifiziert und ohne `revocationDate`
  (Erstattung → wieder gesperrt, falls die Testzeit vorbei ist). Kaufen über
  `Product.products(for:)` + `purchase()`, „Käufe wiederherstellen“ über `AppStore.sync()`.
  `Transaction.updates` meldet Käufe von anderen Geräten, „Kaufen erlauben“ und Erstattungen
  als Event `unlockChanged`.
- **Fail open**: Schlägt `AppTransaction` oder StoreKit fehl (z. B. `StoreKitError.unknown`,
  offline ohne Cache) oder ist etwas `.unverified`, wird **nicht** gesperrt. Die App fragt
  nach einer Minute, bei jeder Rückkehr in die App und beim nächsten Start erneut.
- **Gesperrt** vor dem Start und nach Ablauf sind nur Lernen, Rezitieren, Einprägen, Abhören und „Vers
  hinzufügen“ (`LOCKED_ROUTES`); sie zeigen den Bezahl-Bildschirm. Lesen, Verse ansehen,
  Fortschritt, Einstellungen, Export, Backup, Anki-Import und Sync bleiben frei – keine
  Daten als Geisel. Nichts davon steht in der Datenbank oder im Backup.
- Der Bezahl-Bildschirm nennt den Preis aus dem Store (`Product.displayPrice`), die
  übrigen Testtage und den Grund (Entwicklung, Hosting, Server, App-Store-Gebühren). **Kein Link zur Web-App** und
  kein Hinweis, wie man dort kostenlos lernt (App-Store-Richtlinie 3.1.1/3.1.3).
- Der **Willkommens-Bildschirm** nennt auf iOS vor dem Start Dauer, spätere Sperren und Preis
  (Richtlinie 3.1.1, `TrialIntro` in `screens/Onboarding.tsx`).
- Texte der App nennen **keine anderen Plattformen** (Richtlinie 2.3.10); `i18n-strings.test.ts`
  prüft das.
- Mindestziel ist iOS 15 (StoreKit 2).
- **Privacy Manifest** `ios/App/App/PrivacyInfo.xcprivacy`: neue Datenarten oder „Required
  Reason APIs“ dort eintragen, passend zur Datenschutzerklärung und zu App Store Connect.
- **Verschlüsselung:** `ITSAppUsesNonExemptEncryption` ist `false`: Die App nutzt nur HTTPS des
  Systems. Das SQLite-Plugin bringt SQLCipher mit, die Datenbank bleibt aber unverschlüsselt
  (`iosIsEncryption: false`). Wer das ändert, muss die Angabe neu prüfen.

#### Einrichtung in App Store Connect (einmalig)

1. **Vertrag für kostenpflichtige Apps** (Geschäftliches → Verträge) annehmen,
   **Bankkonto** und **Steuerformulare** ausfüllen. Ohne aktiven Vertrag liefert
   `Product.products(for:)` nichts – der Kaufknopf meldet dann einen Fehler.
2. **EU-Händlerstatus** (Digital Services Act) angeben: als Händler werden Adresse,
   Telefon und E-Mail im EU-App-Store angezeigt.
3. **App Store Small Business Program** beantragen (15 % statt 30 % Provision bei unter
   1 Mio. USD Umsatz im Jahr).
4. Bei der App unter **Monetarisierung → In-App-Käufe** einen **nicht verbrauchbaren**
   Kauf anlegen: Produkt-ID `de.biblez.app.full` (genau so, sie steht im Code),
   Referenzname „Vollversion“, Preis (geplant 6,99 €), Anzeigename und Beschreibung in
   Deutsch und Englisch, Screenshot des Bezahl-Bildschirms für die Prüfung.
   Den Kauf mit der nächsten App-Version **zur Prüfung einreichen** (beim ersten Mal
   zusammen mit dem Build).
5. Genauso einen zweiten **nicht verbrauchbaren** Kauf für die Testzeit anlegen: Produkt-ID
   `de.biblez.app.trial14`, Preis **0**, Anzeigename „14-day Trial“ (Deutsch „14 Tage
   Testzeit“). Das Namensmuster „XX-day Trial“ gibt Apple vor. „Familienfreigabe“ aus lassen.
   Beide Käufe zusammen mit der App-Version einreichen.
6. Die App selbst bleibt **kostenlos** (Preisstufe 0). In der App-Beschreibung erwähnen:
   „14 Tage kostenlos testen, danach einmaliger Kauf der Vollversion“.
7. Die **Capability „In-App Purchase“** ist für App-IDs automatisch aktiv; Signatur
   per API-Schlüssel wie unter „Builds in GitHub Actions“.

#### Store-Eintrag (Texte und Screenshots)

Im Layout von `fastlane deliver`; ohne fastlane einfach nach App Store Connect kopieren.

| Was | Wo |
|-----|----|
| Name, Untertitel, Schlüsselwörter, Beschreibung, Werbetext, Links | `fastlane/metadata/{de-DE,en-US}/*.txt` (Längen prüft `store-metadata.test.ts`) |
| Hinweise für die Prüfer | `fastlane/metadata/review_information/notes.txt` |
| Screenshots iPhone 6,9" (1320 × 2868) und 6,3" (1206 × 2622), iPad 13" (2064 × 2752) | `fastlane/screenshots/{de-DE,en-US}/` |
| Kopfzeile (3840 × 1646) und Suchergebnisse (3840 × 2560) der Produktseite | `fastlane/creative/{de-DE,en-US}/` (von Hand hochladen) |
| Screenshots der beiden Käufe für die Prüfung | `fastlane/iap-review/{trial14,full}.png` |

`pnpm screenshots:ios` erzeugt die Screenshots neu, `pnpm creative:ios` Kopfzeile und Suchergebnisse.

Texte der In-App-Käufe:

| Kauf | Sprache | Anzeigename | Beschreibung |
|------|---------|-------------|--------------|
| `de.biblez.app.trial14` | DE | 14 Tage Testzeit | Alle Funktionen 14 Tage kostenlos |
| | EN | 14-day Trial | All features free for 14 days |
| `de.biblez.app.full` | DE | Vollversion | Einmal kaufen, dauerhaft lernen |
| | EN | Full version | Buy once, keep learning for good |

#### Testen (TestFlight, Sandbox)

- Builds aus GitHub Actions per TestFlight installieren (Häkchen „TestFlight“ oder Tag).
  Käufe in TestFlight laufen über die **Sandbox**: Es wird nichts abgebucht.
- Eigenes **Sandbox-Konto** unter App Store Connect → Benutzer und Zugriff → Sandbox
  anlegen und auf dem iPhone unter Einstellungen → App Store → Sandbox-Account anmelden.
  Dort lässt sich auch der **Kaufverlauf löschen**, um erneut zu kaufen; Erstattungen
  testet man mit „Kaufen erlauben“/Rückerstattung im Sandbox-Konto.
- Auch die Testzeit läuft dort über die Sandbox; „Kaufverlauf löschen“ setzt sie zurück.
  In Test-Builds (Häkchen „developer switch“ beim Start des Workflows, bzw.
  `BIBLEZ_DEVELOPER_SWITCH=on` beim Bauen) erscheint in den Einstellungen der Abschnitt
  **„Entwickler (nur TestFlight)“**: „Testzeit abgelaufen“ (Beginn vor 15 Tagen), „Testzeit neu“
  (Beginn jetzt), „Zurück zur echten Testzeit“. Das Plugin verweigert diese Schalter in der
  Produktion. Auch Apples Prüfer arbeiten in der Sandbox: **Nur Builds ohne das Häkchen zur
  Prüfung einreichen** (Tag-Builds haben es nie).
- Im Browser (E2E) simuliert `window.biblezSimulateUnlock({ trialStartedAt, purchased,
  environment })` die iOS-App (nur im Speicher, `null` beendet es);
  `apps/client/e2e/smoke.mjs` prüft damit Sperre, Bezahl-Bildschirm, Entwicklerschalter
  und Kauf. Den echten Ablauf (Preis, Kaufdialog, Wiederherstellen, `Transaction.updates`)
  kann nur ein iPhone mit TestFlight prüfen.

## Builds in GitHub Actions

`.github/workflows/build.yml` baut die Pakete für Android und iOS:

| Auslöser | Android | iOS |
|----------|---------|-----|
| Pull Request, der `android/`, `ios/` o. Ä. ändert | Debug- oder Release-APK | nur mit App-Store-Connect-Secrets: signiertes `.ipa` |
| Actions → Build → *Run workflow* | wie oben | immer; ohne Secrets Simulator-Build, Häkchen „TestFlight“ lädt hoch |
| Tag `v1.2.3` pushen | wie oben + GitHub-Release mit APK (wartet nicht auf iOS) | nur mit Secrets: Upload zu TestFlight |

Die Pakete hängen als Artefakte `android` und `ios` am Lauf. Ohne Secrets
entsteht ein Debug-APK; iOS läuft dann nur, wenn der Workflow von Hand
gestartet wird (unsignierter Simulator-Build, prüft nur, dass alles
kompiliert) – macOS-Runner sind knapp und langsam. Secrets unter *Settings → Secrets and variables → Actions*:

| Secret | Inhalt |
|--------|--------|
| `ANDROID_KEYSTORE_BASE64` | `base64 -w0 ~/.biblez/biblez-upload.jks` |
| `BIBLEZ_KEYSTORE_PASSWORD`, `BIBLEZ_KEY_ALIAS`, `BIBLEZ_KEY_PASSWORD` | wie in `keystore.properties` |
| `APPLE_TEAM_ID` | Team-ID aus dem Apple-Developer-Konto (10 Zeichen) |
| `APPSTORE_KEY_ID`, `APPSTORE_ISSUER_ID` | App Store Connect → Benutzer und Zugriff → Integrationen → API-Schlüssel |
| `APPSTORE_KEY_P8` | Inhalt der heruntergeladenen `AuthKey_….p8` |
| `BIBLEZ_OPERATOR_NAME`, `…_STREET`, `…_CITY`, `…_COUNTRY`, `BIBLEZ_EMAIL`, `BIBLEZ_HOSTING_PROVIDER` | optional, nur iOS: Verantwortlicher in der Datenschutzerklärung der App |

iOS signiert automatisch über den API-Schlüssel (Rolle **Admin**, damit Xcode
das Verteilungszertifikat in der Cloud anlegen darf) – keine Zertifikate oder
Profile im Repo. Vorher einmalig in App Store Connect die App mit der
Bundle-ID `de.biblez.app` anlegen. Die Build-Nummer ist die Laufnummer des
Workflows, die Version kommt aus der Root-`package.json`.

### Eine Version veröffentlichen

1. `version` und `versionCode` in `package.json`, Änderungsnotizen (DE/EN), für iOS
   `fastlane/metadata/{de-DE,en-US}/release_notes.txt`. Hat sich die Oberfläche geändert:
   `pnpm screenshots` und `pnpm screenshots:ios`. `pnpm audit --prod` ansehen, `pnpm check`.
2. Nach `main` mergen und den Server ausrollen (`pnpm uberspace:deploy`), **bevor** die Apps
   erscheinen: Neue Apps dürfen auf keinen älteren Server treffen.
3. Tag setzen und pushen (`git tag v1.2.3 && git push origin v1.2.3`). Daraus entstehen
   GitHub-Release, F-Droid-Repo und der TestFlight-Build.
4. Scheitert nur iOS, weil kein macOS-Runner frei war („not acquired by Runner“): am Lauf
   *Re-run failed jobs* wählen. Das Android-Release ist davon unabhängig.
5. Das `.aab` aus dem Artefakt `android` in der Play Console hochladen; den TestFlight-Build
   auf einem iPhone prüfen und in App Store Connect einreichen.

## F-Droid

Die Android-App ist frei von Google-Diensten (kein Firebase, kein `google-services`, keine
Google-Schriften, kein signierter Abhängigkeits-Blob in APK/AAB) und kann daher über
F-Droid verteilt werden. Zwei Wege, beide aus demselben Repo:

- **IzzyOnDroid** (schnell): nimmt die signierte APK aus dem GitHub-Release
  (`BibleZ-<version>.apk`, entsteht beim Tag `v*`, siehe „Builds in GitHub Actions“; dafür
  müssen die Keystore-Secrets gesetzt sein). Aufnahme per Issue bei IzzyOnDroid
  (gitlab.com/IzzyOnDroid/repo).
- **f-droid.org** (offiziell): F-Droid baut selbst aus dem Quellcode. Rezept-Entwurf:
  `docs/fdroid/de.biblez.app.yml`, einzureichen als Merge Request in
  gitlab.com/fdroid/fdroiddata (`metadata/de.biblez.app.yml`). Neue Tags `v*` erkennt
  F-Droid selbst (liest `version`/`versionCode` aus `package.json`).
  **Offen:** Die App liefert die WebAssembly von sql.js mit (Anki-Import/-Export, auch
  auf Android). F-Droid verlangt, dass sie im Rezept aus dem Quellcode gebaut wird
  (Emscripten); bis dahin meldet der Scanner genau diese eine Datei.

Store-Texte, Icon und Screenshots liegen im Fastlane-Format unter
`fastlane/metadata/android/{de-DE,en-US}/` und werden von beiden gelesen. Screenshots neu:
`pnpm screenshots`; Icon kommt aus `pnpm icons`. Die Vorstellungsgrafik für Google Play
(1024 × 500, `images/featureGraphic.png`, DE und EN) baut `pnpm feature-graphic` aus Icon,
App-Schriften und dem Lern-Screenshot (nach neuen Screenshots neu erzeugen).

Rezept lokal prüfen (wie der F-Droid-Scanner):

```bash
python3 -m venv /tmp/fd && /tmp/fd/bin/pip install fdroidserver
mkdir -p /tmp/fdd/metadata /tmp/fdd/config && cd /tmp/fdd
# Kategorien von fdroiddata/config/categories.yml holen; im Rezept Repo und commit
# auf den lokalen Checkout bzw. einen Commit setzen
sed -e "s#^Repo: .*#Repo: $OLDPWD#" -e "s#commit: v.*#commit: $(git -C $OLDPWD rev-parse HEAD)#" \
  $OLDPWD/docs/fdroid/de.biblez.app.yml > metadata/de.biblez.app.yml
printf 'sdk_path: /opt/android-sdk\n' > config.yml && chmod 600 config.yml
/tmp/fd/bin/fdroid scanner -e de.biblez.app
```

## Bibeltexte

| ID | Übersetzung | Quelle | Lizenz |
|----|-------------|--------|--------|
| `lut1912` | Luther 1912 | seven1m/open-bibles (OSIS) | gemeinfrei |
| `elb1905` | Elberfelder 1905 (unrevidiert) | scrollmapper/bible_databases (JSON) | gemeinfrei |
| `kjv` | King James Version | seven1m/open-bibles (OSIS) | gemeinfrei, außer UK (Crown Copyright) |
| `bsb` | Berean Standard Bible | seven1m/open-bibles (USFX) | gemeinfrei (CC0, seit 2023) |
| `web` | World English Bible | seven1m/open-bibles (USFX) | gemeinfrei |

Quellen sind auf einen Commit festgelegt und per SHA-256 geprüft
(`packages/core/scripts/build-bibles.ts`). Eine weitere Übersetzung = ein
Eintrag in `SOURCES`, sofern ihr Format (OSIS, USFX, scrollmapper-JSON)
schon unterstützt wird. Die erzeugten Dateien werden nicht eingecheckt.
Tippfehler der Quelle berichtigt `corrections` am jeweiligen Eintrag (bisher Luther 1912,
sechs Stellen in Ps 119).

## Datenschutzerklärung in der App

Die App zeigt ihre Datenschutzerklärung selbst (Einstellungen → „Datenschutzerklärung“,
`#/privacy`, Texte `priv*` in `apps/client/src/i18n-strings.ts`). Name, Anschrift, E-Mail und
Hosting-Anbieter stehen nie im Repository: `apps/client/vite.config.ts` liest sie beim Bauen aus
denselben Variablen wie die Website (`BIBLEZ_OPERATOR_NAME`, `…_STREET`, `…_CITY`, `…_COUNTRY`,
`BIBLEZ_EMAIL`, `BIBLEZ_HOSTING_PROVIDER`) – aus der Umgebung, aus `BIBLEZ_ENV_FILE`, aus `.env`
im Repo (git-ignoriert) oder aus `../biblez-website/.env`. Liegt das Website-Repo daneben, braucht
es also nichts weiter. Der iOS-Build in GitHub Actions nimmt sie aus gleichnamigen Secrets.
Ohne die Angaben verweist die App für Name und Anschrift auf
biblez.de/datenschutz. Release-Builds (Uberspace, Android) deshalb dort bauen, wo die
`.env` liegt.

## Wichtige Regeln im Code

- **Jede geplante Karte = eine Anki-Karte.** Neue Übungsformen sind
  Antwortmodi, keine neuen Karten.
- **Wiederholungen werden nur angehängt.** Der Kartenzustand wird immer aus
  dem Verlauf berechnet (`replay`), nie direkt gespeichert.
- **Eine Stufe nach der anderen:** Stufe n+1 wird am Folgetag aktiv, sobald
  Stufe n eine Stabilität ≥ 7 Tage hat; Stufe n ruht dann.
- **Anki-IDs (Notiz, Karte, GUID) werden einmal vergeben und nie geändert**,
  damit wiederholte Exporte keine Duplikate erzeugen.
