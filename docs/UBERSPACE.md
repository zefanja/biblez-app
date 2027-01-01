# BibleZ auf Uberspace 8

Produktiv läuft BibleZ auf einem **Uberspace 8**-Asteroiden. Das Docker-/Portainer-Setup
([DEPLOY.md](DEPLOY.md)) bleibt unverändert für Tests. Das Deployment geht vom eigenen Rechner
aus, mit `pnpm uberspace:deploy`.

Quelle der Uberspace-Befehle: [u8manual.uberspace.de](https://u8manual.uberspace.de/)
(Stand Dezember 2026, Release 8.1).

## Aufbau

Auf Uberspace gibt es kein Docker und kein eigenes nginx. Der Kontoserver liefert dort deshalb
**auch die Web-App selbst aus** (`BIBLEZ_WEB_DIR`, mit denselben Cache- und Sicherheits-Headern
wie `docker/nginx.conf`). Ein einziger Prozess hängt als Web-Backend an der BibleZ-Domain:

```
Internet ─ Caddy (Uberspace, HTTPS, Let's Encrypt) ─ Web-Backend app.biblez.de/ → Port 3000
                                                      └─ node main.js: /api, /admin, Web-App
```

| | Docker / Portainer (Test) | Uberspace 8 (Produktion) |
|---|---|---|
| Web-App | nginx-Container | Node-Server (`BIBLEZ_WEB_DIR`) |
| Prozess | Container `biblez-server` | systemd-User-Service `biblez` |
| HTTPS | eigener Reverse Proxy | Caddy von Uberspace |
| Client-IP (Rate-Limits) | `X-Real-IP` von nginx | `X-Forwarded-For` von Caddy (`BIBLEZ_IP_HEADER`) |
| Daten | Volume `biblez-data` | `~/biblez/data/biblez.db` |
| Update | Portainer pollt `main` | `pnpm uberspace:deploy` |

Auf dem Asteroiden:

```
~/biblez/
  biblez.env                 Einstellungen (wie die Umgebungsvariablen in Docker)
  current -> releases/…      laufende Version
  releases/<zeit>-<commit>/  main.js, cli.js, admin/, web/, run.sh, backup.sh
  data/biblez.db             Konten und abgeglichene Lerndaten
  data/backups/              Kopie vor jedem Deployment und eine pro Wochentag
```

## Einmalige Einrichtung

### 1. SSH

Benutzername und Host stehen im Dashboard unter *Datasheet*. Schlüssel hinterlegen (Dashboard
oder `uberspace ssh key add "<öffentlicher Schlüssel>"`), dann lokal in `~/.ssh/config`:

```
Host biblez-uberspace
  Hostname <host>.uberspace.de
  User <asteroid>
```

### 2. Node.js

BibleZ braucht Node **22.12 oder neuer** (`node:sqlite`, Webserver-Paket). Uberspace bietet 22, 24 (Standard) und 26.
Wer die Version wie im Docker-Image will:

```bash
uberspace tool nodejs version set 22
```

Node 24 geht auch. Nach einem Wechsel den Dienst neu starten (`systemctl --user restart biblez`).

### 3. Einstellungen

Auf dem Asteroiden `~/biblez/biblez.env` anlegen, Vorlage:
[`deploy/uberspace/biblez.env.example`](../deploy/uberspace/biblez.env.example).

```bash
mkdir -p ~/biblez/data
nano ~/biblez/biblez.env
chmod 600 ~/biblez/biblez.env
```

Wichtig für Uberspace:

- Die Shell liest die Datei (`run.sh`): Werte mit Leerzeichen oder `< > $ & ; '` in einfache
  Anführungszeichen setzen, z. B. `BIBLEZ_MAIL_FROM='BibleZ <biblez@example.org>'`.
- `HOST=0.0.0.0`: Web-Backends erreichen den Prozess nicht über `127.0.0.1`/`localhost`.
- `BIBLEZ_SECURE_COOKIES=always`: TLS endet bei Caddy, http wird auf https umgeleitet.
- `BIBLEZ_IP_HEADER=x-forwarded-for`: Caddy setzt kein `X-Real-IP`. Ohne die Einstellung
  zählen die Anmelde-Sperren für alle Besucher gemeinsam.
- `BIBLEZ_PUBLIC_URL`: die Domain aus Schritt 6, also `https://app.biblez.de`.

### 4. Erstes Deployment (lokal)

```bash
cp deploy/uberspace/deploy.env.example deploy/uberspace/deploy.env   # nicht im Git
# UBERSPACE_HOST=biblez-uberspace eintragen
pnpm uberspace:deploy
```

Das Skript baut alles, lädt es nach `~/biblez/releases/…` und setzt `current`. Der Neustart
schlägt beim ersten Mal fehl, weil es den Dienst noch nicht gibt: weiter mit Schritt 5.

### 5. Dienst (systemd) auf dem Asteroiden

Uberspace 8 hat kein supervisord mehr, sondern systemd-User-Services.

Die Unit-Dateien liegen im Repository unter `deploy/uberspace/`. Lokal hochkopieren:

```bash
ssh biblez-uberspace mkdir -p .config/systemd/user
scp deploy/uberspace/biblez.service deploy/uberspace/biblez-backup.service deploy/uberspace/biblez-backup.timer biblez-uberspace:.config/systemd/user/
```

Auf dem Asteroiden:

```bash
systemctl --user daemon-reload
systemctl --user enable --now biblez
systemctl --user enable --now biblez-backup.timer
journalctl --user --unit biblez      # Log, dort steht auch der Einrichtungscode des ersten Admins
```

### 6. Domain und Web-Backend

BibleZ bekommt ein Web-Backend **nur für seine eigene Domain**. Andere Domains auf demselben
Asteroiden (z. B. die Website) bleiben beim Standard-Backend (Apache) und merken nichts davon.

```bash
uberspace web domain add app.biblez.de             # zeigt die DNS-Einträge (A/AAAA)
uberspace web backend add app.biblez.de/ port 3000  # nur diese Domain an BibleZ
uberspace web backend list
```

Danach sollte die Liste so aussehen:

```
  Domain          Path   Destination   Port   Prefix
  *               /      APACHE        None   keep
  app.biblez.de   /      PORT          3000   keep
```

**Nicht** `uberspace web backend add / port 3000 --force`: Das ersetzt das Standard-Backend und
schickt dann alle Domains des Asteroiden zu BibleZ, auch die Website.

Der Port muss auf dem Asteroiden frei sein. Belegt schon eine andere Anwendung 3000, einen
anderen wählen und an zwei Stellen eintragen: `PORT` in `~/biblez/biblez.env` und
`UBERSPACE_PORT` in `deploy/uberspace/deploy.env`.

Das HTTPS-Zertifikat holt Caddy von selbst, sobald die DNS-Einträge stimmen.

### 7. E-Mail (optional)

Postfach anlegen (die Domain muss als Mail-Domain eingerichtet sein, siehe Handbuch
*Mail → Domains*):

```bash
uberspace mail address add biblez@example.org
```

In `biblez.env`:

```
BIBLEZ_SMTP_URL='smtps://biblez%40example.org:<passwort>@<host>.uberspace.de:465'
BIBLEZ_MAIL_FROM='BibleZ <biblez@example.org>'
```

Die Anführungszeichen sind nötig (sonst: `syntax error near unexpected token newline`).
Uberspace 8 prüft den Absender: `BIBLEZ_MAIL_FROM` muss eine Adresse des Asteroiden sein.

### 8. Prüfen

```bash
BIBLEZ_URL=https://biblez.example.org node apps/client/e2e/smoke.mjs
```

## Umzug der Daten aus Portainer

Nur nötig, wenn die Konten aus der Docker-Installation mit umziehen sollen.

```bash
# auf dem Docker-Host: konsistente Kopie im laufenden Betrieb
docker exec biblez-server node -e "new (require('node:sqlite').DatabaseSync)('/data/biblez.db').exec(\"VACUUM INTO '/data/backup.db'\")"
docker cp biblez-server:/data/backup.db ./biblez-umzug.db
scp ./biblez-umzug.db biblez-uberspace:biblez/data/biblez-umzug.db
```

Auf dem Asteroiden:

```bash
systemctl --user stop biblez
mv ~/biblez/data/biblez-umzug.db ~/biblez/data/biblez.db
systemctl --user start biblez
```

Danach die alte Installation nicht weiter benutzen (sonst laufen die Daten auseinander), oder
dort nur noch testen. Ändert sich die Adresse, müssen Android-/iOS-Nutzer unter
*Einstellungen → Konto* die neue Adresse eintragen. Die Web-App unter der neuen Domain hat eigene
Browserdaten: Lerndaten kommen per Anmeldung und Sync zurück, oder per Backup-Datei.

## Updates

```bash
pnpm uberspace:deploy               # bauen, hochladen, umschalten, neu starten, Health-Check
pnpm uberspace:deploy --build-only  # nur bauen, nach .out/uberspace/release
pnpm uberspace:deploy --rollback    # zurück auf die vorige Version
```

Vor jedem Umschalten sichert das Skript die Datenbank nach `data/backups/before-<version>.db`.
Hat die neue Version die Datenbank migriert, nach einem Rollback diese Kopie zurückspielen
(Dienst stoppen, Datei als `data/biblez.db` kopieren, starten). Es bleiben die letzten 5
Versionen und Kopien (`UBERSPACE_KEEP`), Kopien aber höchstens 7 Tage (siehe [Sicherung](#sicherung)).

Admin-Befehle (wie `docker exec … node cli.js`):

```bash
cd ~/biblez/current
BIBLEZ_DB=~/biblez/data/biblez.db node cli.js list
BIBLEZ_DB=~/biblez/data/biblez.db node cli.js reset admin            # neuer Code für ein Konto
BIBLEZ_DB=~/biblez/data/biblez.db node cli.js create-admin anna "Anna Beispiel"
```

## Mehrere Gemeinden

Ein Server kann mehrere Gemeinden (oder Gruppen) bedienen, ohne für jede eine eigene Instanz
aufzusetzen. Jede Gemeinde bekommt eine eigene Adresse, z. B. `https://gemeinde-a.biblez.de`, mit
eigenem Dashboard, eigenen Admins, Personen, Gruppen, Einstellungen und einer **eigenen
Datenbank-Datei** (`data/tenants/gemeinde-a.db`). `app.biblez.de` bleibt, wie es ist.

**Einmalig** in `~/biblez/biblez.env` (danach `systemctl --user restart biblez`):

```bash
BIBLEZ_TENANTS_DIR=$HOME/biblez/data/tenants
BIBLEZ_TENANT_URL='https://{tenant}.biblez.de'
```

Im DNS am besten einmal `*.biblez.de` als A/AAAA-Eintrag auf den Asteroiden zeigen lassen
(dieselben Werte wie für `app.biblez.de`), dann braucht eine neue Gemeinde keinen DNS-Eintrag.

**Pro neuer Gemeinde** (Kurzname: a–z, 0–9, `-`):

```bash
cd ~/biblez/current
node cli.js create-tenant gemeinde-a "Ev. Gemeinde Musterstadt" --email pfarramt@example.org
uberspace web domain add gemeinde-a.biblez.de
uberspace web backend add gemeinde-a.biblez.de/ port 3000
```

`create-tenant` legt die Datenbank und den ersten Admin an und zeigt Einrichtungscode und Link.
Mit `--email` (und eingerichteter E-Mail, Schritt 7) bekommt die Gemeinde die Einladung direkt;
sonst den Link selbst weitergeben. Danach verwaltet die Gemeinde alles selbst im Dashboard,
auch ob sich Leute selbst registrieren dürfen (*Einstellungen*).

In der App gibt man als Server die Adresse der Gemeinde ein (`gemeinde-a.biblez.de`).

Weitere Befehle:

```bash
node cli.js tenants                               # alle Gemeinden mit Personenzahl
node cli.js --tenant gemeinde-a list              # Personen einer Gemeinde
node cli.js --tenant gemeinde-a reset admin       # neuer Code, wenn sich dort niemand mehr anmelden kann
```

- Eine Adresse, zu der es keine Datei gibt, bekommt „Unter dieser Adresse gibt es keine Gemeinde“;
  es entsteht nie automatisch eine Datenbank.
- Reserviert (keine Gemeinde): `app`, `www`, `admin`, `api`, `mail` und ähnliche.
- Sicherung: `backup.sh` kopiert jede Gemeinde nach `data/backups/tenants/<kurzname>-daily-N.db`.
- Gemeinde entfernen: Dienst stoppen, `data/tenants/<kurzname>.db` (samt `-wal`/`-shm`) wegräumen,
  Dienst starten, dann Web-Backend und Domain der Gemeinde wieder entfernen (siehe
  `uberspace web backend --help` und `uberspace web domain --help`).
- Datenschutz: Der Betreiber ist allein **Verantwortlicher** (Datenschutzerklärung in der App,
  `#/privacy`); die Admins einer Gemeinde arbeiten in seinem Auftrag (Art. 29 DSGVO). Mit jeder
  Gemeinde eine Vereinbarung über die Kontoverwaltung schließen (Vertraulichkeit der Admins,
  keine eigenen Zwecke). Ihre Daten liegen getrennt und lassen sich einzeln löschen (eine Datei).

## Sicherung

- Uberspace macht tägliche und wöchentliche Snapshots von `~` (sieben Wochen, unter `/backup`).
  Eine SQLite-Datei kann dort mitten in einem Schreibvorgang landen. Deshalb legt
  `biblez-backup.timer` jede Nacht zusätzlich eine konsistente Kopie an
  (`data/backups/daily-1.db` … `daily-7.db`), die dann in den Snapshots steckt.
- Danach löscht `backup.sh` seine eigenen Kopien, die älter als 7 Tage sind (`daily-*`, `before-*`, auch die
  der Gemeinden), damit gelöschte Konten nicht darin liegen bleiben. Andere Dateien in `data/backups` bleiben:
  von Hand angelegte Kopien selbst aufräumen.
- Wiederherstellen: Dienst stoppen, Kopie als `data/biblez.db` ablegen, Dienst starten.
  Eine Gemeinde genauso mit `data/backups/tenants/<kurzname>-daily-N.db` → `data/tenants/<kurzname>.db`.
