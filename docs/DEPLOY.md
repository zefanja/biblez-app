# BibleZ selbst hosten (Docker / Portainer)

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
Eine Selbstregistrierung gibt es nicht.

Code abgelaufen oder alle Admins ausgesperrt? In Portainer unter *Containers →
biblez-server → Console* (oder per `docker exec`):

```bash
docker exec biblez-server node cli.js list
docker exec biblez-server node cli.js reset admin            # neuer Code für ein Konto
docker exec biblez-server node cli.js create-admin anna "Anna Beispiel"
```

## Anmelden in der App

Die App funktioniert ohne Konto. Wer eins hat, meldet sich unter
**Einstellungen → Konto** an (oder richtet es dort mit dem Einrichtungscode ein).
In der Web-App unter derselben Adresse ist der Server schon eingetragen; in der
Android-/iOS-App gibt man die Adresse ein, z. B. `biblez.meine-gemeinde.de`.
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
