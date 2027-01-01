# BibleZ

Bibelverse auswendig lernen – ein paar Minuten am Tag, ganz in deinem Tempo.
Web-App (PWA) mit iOS- und Android-Version über Capacitor.

**[biblez.de](https://biblez.de)** · [im Browser starten](https://app.biblez.de) ·
[F-Droid-Repo](https://repo.biblez.de) · [APK](https://github.com/zefanja/biblez-app/releases/latest)

- **Kurze Abschnitte** (3–7 Wörter), automatisch geteilt und von Hand anpassbar
- **Drei Hilfestufen** – Lücken, die mehr werden → Anfangsbuchstaben → nur die Stelle –
  eine Stufe nach der anderen
- **FSRS** als Wiederholungsplaner, zwei Knöpfe: *Nochmal* / *Gut*
- **Anki-Export jederzeit**, mit vollständigem Lernverlauf und FSRS-Zustand,
  kompatibel zum Anki-Add-on [Bible Memorizer](https://github.com/zefanja/bible-memorizer)
- **Freie Bibelübersetzungen**: Luther 1912, Elberfelder 1905,
  King James Version, Berean Standard Bible, World English Bible – oder eigener Text
- **Kein Konto nötig, kein Tracking** – ohne Konto bleiben alle Lerndaten auf dem Gerät;
  ein freiwilliges Konto gleicht sie zwischen Geräten ab
- **Verwaltung für Gemeinden** (optional, selbst gehostet): Personen, Gruppen und
  Rollen in einem Dashboard; Konten legen Admins an, auf Wunsch auch mit
  Selbstregistrierung

## Entwicklung

```bash
pnpm install
```

```bash
pnpm bibles
```

```bash
pnpm dev
```

Selbst hosten (Docker/Portainer, immer die aktuelle Version): [docs/DEPLOY.md](docs/DEPLOY.md);
auf Uberspace 8 ohne Docker: [docs/UBERSPACE.md](docs/UBERSPACE.md)

Details, Tests und Architektur: [docs/ENTWICKLUNG.md](docs/ENTWICKLUNG.md)

## Lizenz

Code: [MIT](LICENSE). Die Namen „BibleZ“ und „Bible Memorizer“ sowie das Logo
sind von der Lizenz ausgenommen. Bibeltexte: siehe die jeweilige Übersetzung
(alle eingebundenen Übersetzungen sind gemeinfrei).
