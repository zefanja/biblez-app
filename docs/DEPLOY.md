# BibleZ selbst hosten (Docker / Portainer)

Die Web-App ist eine rein statische Seite: Ein nginx-Container liefert sie aus.
**Auf dem Server werden keine Lerndaten gespeichert** – jeder Browser hält seine
eigenen Daten (SQLite in IndexedDB). Deshalb braucht der Container kein Volume,
und ein Update oder Neustart berührt den Lernstand niemandes.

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
4. **Environment variables** (optional): `BIBLEZ_PORT` = `8080` – der Port, unter
   dem BibleZ auf dem Host erreichbar ist (Standard 8080).
5. **Deploy the stack.** Portainer klont das Repository und baut das Image
   (erstes Mal ca. 1–2 Minuten, danach dank Cache schneller).

Danach prüft Portainer alle 5 Minuten, ob es einen neuen Commit auf `main` gibt,
baut dann neu und ersetzt den Container. `pull_policy: build` in der
`docker-compose.yml` sorgt dafür, dass bei jedem Redeploy wirklich neu gebaut
wird. `index.html` wird nie zwischengespeichert, so laden Browser nach einem
Update sofort die neue Version.

Aufrufen: `http://<server>:8080/`

## HTTPS (empfohlen)

Für die Installation auf dem Homescreen (PWA) und das Teilen-Menü im mobilen
Browser verlangen Browser HTTPS. Am einfachsten über einen vorhandenen
Reverse Proxy (Nginx Proxy Manager, Traefik, Caddy …), der auf den Container
weiterleitet. Ohne HTTPS funktioniert das Lernen trotzdem.

## Gut zu wissen

- **Build braucht Internet:** npm-Pakete und die Bibeltexte (Quellen von
  `raw.githubusercontent.com`, per SHA-256 geprüft) werden beim Bauen geladen.
- **Alte Images:** Jeder Neubau hinterlässt das vorherige Image. Gelegentlich in
  Portainer unter *Images → Unused* aufräumen oder `docker image prune` ausführen.
- **Hinter einem Proxy bauen:** Der Build nutzt `HTTP(S)_PROXY`, und ein
  zusätzliches CA-Zertifikat kann als Build-Secret `ca` übergeben werden
  (siehe `Dockerfile`).
- **Lerndaten sichern:** in der App unter Einstellungen → „Backup speichern“
  (pro Gerät/Browser).

## Ohne Portainer

```bash
docker compose up -d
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
