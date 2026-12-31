# BibleZ selbst hosten (Docker / Portainer)

Ohne Docker auf Uberspace 8 (unsere Produktion): [UBERSPACE.md](UBERSPACE.md).

Der Stack besteht aus zwei Containern:

| Container | Inhalt | Daten |
|-----------|--------|-------|
| `biblez` | Web-App (statische Seite, nginx); leitet `/api` und `/admin` an den Server weiter | keine |
| `biblez-server` | Kontoserver und **Verwaltungs-Dashboard** unter `/admin` | Volume `biblez-data` (SQLite-Datei `/data/biblez.db`) |

**Lerndaten liegen weiterhin nicht auf dem Server**, sondern im Browser (SQLite in
IndexedDB). Der Server speichert nur Konten, Gruppen und das Änderungsprotokoll.

## Portainer: Stack aus dem Git-Repository (immer aktuelle Version)

1. **Stacks → Add stack**, Name z. B. `biblez`.
2. **Build method: Repository**
   - Repository URL: `https://github.com/zefanja/biblez-app`
   - Repository reference: `refs/heads/main`
   - Compose path: `docker-compose.yml`
   - Authentication: aus (das Repository ist öffentlich)
3. **GitOps updates** einschalten:
   - Mechanism: **Polling**
   - Fetch interval: z. B. `5m`
   - „Force redeployment“ kann aus bleiben.
4. **Environment variables** (optional):
   - `BIBLEZ_PORT` = `8080` – der Port, unter dem BibleZ auf dem Host erreichbar ist (Standard 8080)
   - `BIBLEZ_ADMIN_USER` = `admin` – Benutzername des ersten Admins
   - `BIBLEZ_SECURE_COOKIES` = `auto` – `always`, wenn BibleZ nur über HTTPS erreichbar ist
   - `BIBLEZ_APP_ORIGINS` – weitere Origins, die sich anmelden dürfen (kommagetrennt), z. B. eine
     Web-App unter einer anderen Domain. Die Android- und iOS-App sind schon erlaubt.
   - E-Mail und Selbstregistrierung (siehe „Selbstregistrierung und E-Mails“ unten):
     `BIBLEZ_PUBLIC_URL`, `BIBLEZ_SMTP_URL`, `BIBLEZ_MAIL_FROM`, `BIBLEZ_SIGNUP`, `BIBLEZ_PRIVACY_URL`, `BIBLEZ_TERMS_URL`
5. **Deploy the stack.** Portainer klont das Repository und baut beide Images
   (erstes Mal ca. 1–2 Minuten, danach dank Cache schneller).

Danach prüft Portainer alle 5 Minuten, ob es einen neuen Commit auf `main` gibt,
baut dann neu und ersetzt die Container. `pull_policy: build` in der
`docker-compose.yml` sorgt dafür, dass bei jedem Redeploy wirklich neu gebaut
wird. Das Volume `biblez-data` bleibt dabei erhalten.

Aufrufen: `http://<server>:8080/` (App) und `http://<server>:8080/admin/` (Verwaltung).

## Erster Admin

Beim **ersten Start** (leere Datenbank) legt der Server das Konto `admin` an und
schreibt einen **Einrichtungscode** ins Log. In Portainer: *Containers →
biblez-server → Logs*. Der Eintrag sieht so aus:

```
 BibleZ: erstes Admin-Konto angelegt / first admin created
   Benutzername / user name:      admin
   Einrichtungscode / setup code: K7QM-4XPA-R2VD
   gültig bis / valid until:      2026-12-26
```

Dann `http://<server>:8080/admin/` öffnen → **„Ich habe einen Einrichtungscode“**
→ Benutzername und Code eingeben → eigenes Passwort wählen. Danach legst du im
Dashboard Gruppen und Personen an. Jede neue Person bekommt ebenfalls einen
Einrichtungscode, den du ihr weitergibst (kopieren oder als Karte drucken).
Eine Selbstregistrierung gibt es nur, wenn du sie einschaltest (siehe unten).

Code abgelaufen oder alle Admins ausgesperrt? In Portainer unter *Containers →
biblez-server → Console* (oder per `docker exec`):

```bash
docker exec biblez-server node cli.js list
docker exec biblez-server node cli.js reset admin            # neuer Code für ein Konto
docker exec biblez-server node cli.js create-admin anna "Anna Beispiel"
```

## Selbstregistrierung und E-Mails

Standardmäßig legen nur Admins Konten an. Mit einem SMTP-Server kann BibleZ zusätzlich
E-Mails verschicken:

- **„Passwort vergessen?“** (sobald SMTP eingerichtet ist): Wer zu seinem Konto eine
  E-Mail-Adresse hat, bekommt einen Link für ein neues Passwort (2 Stunden gültig,
  einmal nutzbar; danach sind alle Geräte abgemeldet). Ohne Adresse setzt weiterhin ein
  Admin den Zugang zurück.
- **Einladungs-Mails** (sobald SMTP eingerichtet ist): Beim Anlegen einer Person mit
  E-Mail-Adresse (und bei „Neuen Code erzeugen“ / „Zugang zurücksetzen“) gibt es das
  Häkchen „Einladung per E-Mail senden“. Die Person bekommt Benutzername,
  Einrichtungscode (14 Tage gültig) und einen Link, der beides ausfüllt.
- **Selbstregistrierung** (zusätzlich `BIBLEZ_SIGNUP=on`): In der App und unter
  `/admin/` gibt es „Neues Konto erstellen“. Name, Benutzername, E-Mail, Passwort und die
  Bestätigung „mindestens 16 Jahre“ (Jüngere brauchen die Einwilligung der Eltern und
  bekommen ihr Konto weiterhin über einen Admin). Der Server schickt einen
  Bestätigungslink; anmelden kann man sich erst danach. Unbestätigte Registrierungen
  werden nach 48 Stunden gelöscht. Neue Konten sind normale Mitglieder ohne Gruppe;
  Admins sehen sie unter *Personen → Unbestätigt* und können sie dort auch von Hand
  bestätigen oder wie jedes Konto deaktivieren.

| Variable | Beispiel | Bedeutung |
|----------|----------|-----------|
| `BIBLEZ_PUBLIC_URL` | `https://biblez.meine-gemeinde.de` | Adresse, unter der die Leute BibleZ öffnen (für die Links in den E-Mails). **Pflicht** für E-Mails |
| `BIBLEZ_SMTP_URL` | `smtps://biblez%40meine-gemeinde.de:geheim@mail.meine-gemeinde.de:465` | SMTP-Server (`smtps://` = TLS auf Port 465, `smtp://` = STARTTLS, meist Port 587). Sonderzeichen im Benutzernamen/Passwort URL-kodieren (`@` → `%40`). `log` schreibt die E-Mails nur ins Log (zum Testen) |
| `BIBLEZ_MAIL_FROM` | `BibleZ <biblez@meine-gemeinde.de>` | Absender; muss zum SMTP-Konto passen |
| `BIBLEZ_SIGNUP` | `on` | Selbstregistrierung einschalten (Standard `off`) |
| `BIBLEZ_STORAGE_MB` | `25` | Speicherplatz pro Konto für die abgeglichenen Lerndaten in MB (Standard 25) |
| `BIBLEZ_PRIVACY_URL` | `https://meine-gemeinde.de/datenschutz` | Link zur Datenschutzerklärung im Registrierungsformular (empfohlen) |
| `BIBLEZ_TERMS_URL` | `https://biblez.de/nutzungsbedingungen/` | Nutzungsbedingungen des Betreibers (für alle Gemeinden gleich): Registrierung nur mit Häkchen, beim Einrichten eines Kontos ein Hinweis |

Fehlt `BIBLEZ_SMTP_URL` oder `BIBLEZ_PUBLIC_URL`, bleibt die Registrierung aus (der Server
schreibt dann eine Warnung ins Log). Die Antworten verraten nicht, ob es zu einer Adresse
ein Konto gibt: Wer sich mit einer schon benutzten Adresse registriert, bekommt keine
Fehlermeldung, sondern an diese Adresse einen Hinweis. Registrierung und „Passwort
vergessen“ sind pro Adresse und Stunde begrenzt.

### Schutz vor Missbrauch

Eingebaut, ohne Einstellung (`apps/server/src/limits.ts`):

| Grenze | Wert |
|--------|------|
| Registrierungen (auch „noch einmal senden“) pro IP-Adresse | 10 pro Stunde |
| Registrierungs-Mails an dieselbe E-Mail-Adresse | 3 pro Stunde |
| Registrierungs-Mails des ganzen Servers, alle Gemeinden zusammen | 100 pro Stunde |
| Passwort-Prüfungen pro IP-Adresse, egal mit welchem Benutzernamen | 200 in 15 Minuten |
| Größe einer Anfrage | 64 KB ohne Anmeldung, sonst 8 MB |
| Lerndaten pro Konto | 25 MB (`BIBLEZ_STORAGE_MB`), gezählt wie im Dashboard angezeigt |

- Bei IPv6 zählt der ganze Anschluss (`/64`) als eine Adresse.
- Namen mit Internetadressen werden bei der Registrierung abgelehnt, damit niemand über die
  Bestätigungsmail Werbung verschickt. Ein unsichtbares Feld im Formular fängt einfache Bots ab.
- 25 MB reichen für etwa 2.000 Abschnitte und 200.000 Wiederholungen, also rund 11 Jahre mit 50
  Wiederholungen am Tag.
- Ist ein Konto voll, gleicht es nicht mehr ab, bis Daten gelöscht sind oder die Grenze erhöht
  ist. Auf dem Gerät lernt man normal weiter.
- Melden sich viele Leute im selben WLAN an (z. B. im Gottesdienst), greift die Grenze von 10
  Registrierungen pro Stunde. Für solche Anlässe die Konten vorher im Dashboard anlegen.
- Gegen große verteilte Angriffe (DDoS) hilft das nicht; das ist Sache des Hosters oder eines
  vorgeschalteten Dienstes.

Hinweis Datenschutz: Mit offener Registrierung verarbeitet der Server Daten von Personen,
die die Gemeinde nicht selbst angelegt hat. Verantwortlich bleibt der Betreiber des Servers;
eine Datenschutzerklärung (`BIBLEZ_PRIVACY_URL`) sollte das abdecken.

## Mehrere Gemeinden auf einem Server

Statt pro Gemeinde einen eigenen Stack aufzusetzen, kann ein Server mehrere Gemeinden bedienen:
jede mit eigener Adresse (`https://gemeinde-a.biblez.de`), eigenem Dashboard und eigener
Datenbank-Datei im Volume. Die Hauptadresse bleibt, wie sie ist.

```yaml
      BIBLEZ_TENANTS_DIR: /data/tenants
      BIBLEZ_TENANT_URL: "https://{tenant}.biblez.de"
```

Davor braucht es einen Reverse-Proxy mit HTTPS für `*.biblez.de` (Wildcard-DNS und
-Zertifikat, z. B. Caddy oder Traefik), der den `Host` an den `biblez`-Container weitergibt
(nginx im Container reicht ihn an den Server durch). Neue Gemeinde:

```bash
docker exec biblez-server node cli.js create-tenant gemeinde-a "Ev. Gemeinde Musterstadt" --email pfarramt@example.org
docker exec biblez-server node cli.js tenants
docker exec biblez-server node cli.js --tenant gemeinde-a reset admin
```

Alles Weitere (Befehle, Sicherung, Datenschutz) steht in [UBERSPACE.md](UBERSPACE.md#mehrere-gemeinden).

## Anmelden in der App

Die App funktioniert ohne Konto. Wer eins hat, meldet sich unter
**Einstellungen → Konto** an (oder richtet es dort mit dem Einrichtungscode ein).
Voreingestellt ist der Server `app.biblez.de`. Für den eigenen Server tippt man
dort auf **„Eigenen Server eintragen“** und gibt die Adresse ein, z. B.
`biblez.meine-gemeinde.de` (auch in der Web-App unter dieser Adresse).
Dafür muss der Server über **HTTPS** erreichbar sein.

Angemeldet gleicht die App die **Lerndaten** (Sammlungen, Abschnitte, Lernstand,
Wiederholungen, Lerneinstellungen) mit dem Server ab, damit sie auf allen Geräten
der Person gleich sind. Übertragen werden nur Änderungen, größere Pakete gzip-komprimiert.
Die Daten liegen pro Konto in derselben SQLite-Datei und werden mit dem Konto
gelöscht. Ein eigener Reverse Proxy davor sollte Anfragen bis **8 MB** zulassen
(Nginx: `client_max_body_size`); der mitgelieferte tut das.

## HTTPS (empfohlen)

Für die Installation auf dem Homescreen (PWA), das Teilen-Menü im mobilen
Browser und **sichere Anmelde-Cookies** braucht es HTTPS. Am einfachsten über einen
vorhandenen Reverse Proxy (Nginx Proxy Manager, Traefik, Caddy …), der auf den
Container `biblez` (Port 8080) weiterleitet und `X-Forwarded-Proto` setzt (machen
die genannten von selbst). Dann setzt der Server das Cookie automatisch mit
`Secure`. Ohne HTTPS funktionieren Lernen und Verwaltung trotzdem, Passwörter
gehen dann aber unverschlüsselt über das Netz – im Internet nur mit HTTPS betreiben.

## Kontodaten sichern

Alle Konten und die abgeglichenen Lerndaten liegen in einer SQLite-Datei im Volume `biblez-data`. Sicherung im
laufenden Betrieb:

```bash
docker exec biblez-server node -e "new (require('node:sqlite').DatabaseSync)('/data/biblez.db').exec(\"VACUUM INTO '/data/backup.db'\")"
docker cp biblez-server:/data/backup.db ./biblez-backup-$(date +%F).db
```

Wiederherstellen: Container stoppen, Datei als `/data/biblez.db` ins Volume
kopieren, Container starten. Geräte, die seit der Sicherung abgeglichen haben,
merken das und laden ihre Lerndaten von selbst noch einmal hoch.

## Gut zu wissen

- **Build braucht Internet:** npm-Pakete und die Bibeltexte (Quellen von
  `raw.githubusercontent.com`, per SHA-256 geprüft) werden beim Bauen geladen.
- **Alte Images:** Jeder Neubau hinterlässt die vorherigen Images. Gelegentlich in
  Portainer unter *Images → Unused* aufräumen oder `docker image prune` ausführen.
- **Hinter einem Proxy bauen:** Der Build nutzt `HTTP(S)_PROXY`, und ein
  zusätzliches CA-Zertifikat kann als Build-Secret `ca` übergeben werden
  (siehe `Dockerfile`).
- **Lerndaten sichern:** in der App unter Einstellungen → „Backup speichern“
  (pro Gerät/Browser).
- **Nur die Web-App, ohne Server:** Der Container `biblez` startet auch allein;
  `/admin` antwortet dann mit einem Fehler 502.

## Ohne Portainer

```bash
docker compose up -d
docker compose logs biblez-server    # Einrichtungscode des ersten Admins
```

```bash
BIBLEZ_PORT=9000 docker compose up -d
```

Installation testen (klickt die App in Chromium komplett durch, braucht das
Repository mit `pnpm install`):

```bash
BIBLEZ_URL=http://<server>:8080 node apps/client/e2e/smoke.mjs
```

Achtung: Der Test legt Beispieldaten im Browser des Tests an, nicht auf dem Server.
