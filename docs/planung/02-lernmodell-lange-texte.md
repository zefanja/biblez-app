# BibleZ – Lange Texte lernen (Vorschlag)

Status: Schritte 1–5 umgesetzt · Stand: 2026-12-11 · Ergänzt `01-produkt-steckbrief.md`

Ideen aus dem Hifz (Sabaq/Sabqi/Manzil, Tikrar, Tasmi'), aus der jüdischen
Lerntradition (laut wiederholen, Chavruta) und von Andrew Davis, übersetzt
in die Regeln von BibleZ. Mockups: Design-Canvas „BibleZ – Mockups Lernmodell“.

## 0. Rahmen: Was bleibt unverändert

- Jede geplante Einheit ist genau eine Anki-Karte (Stufe 1/2/3 → Card 1/2/4).
  **Neue Übungsformen sind Antwortmodi, nie neue Karten.**
- Wiederholungen werden nur angehängt, der Zustand kommt aus `replay()`.
- Eine Stufe nach der anderen, keine Geschwister am selben Tag.
- Zwei Knöpfe: Nochmal / Gut. Kein Streak. Keine Konten, nichts verlässt das Gerät.

Daraus folgt: Die drei Ebenen aus dem Hifz brauchen **kein neues Planungsmodell**.
Sie sind in BibleZ schon da und werden nur sichtbar gemacht.

| Hifz | BibleZ heute | Vorschlag |
|---|---|---|
| Sabaq (neu) | neue Abschnitte, Tageslimit, Schritte 1 → 10 Min. | Einprägen-Schritt vor der ersten Karte (2) |
| Sabqi (frisch) | Karten auf Stufe 1–2 bzw. noch nicht sicher | auf „Heute“ als „Im Lernen festigen“ zeigen (1) |
| Manzil (alt) | Stufe 3, „Sicher im Gedächtnis“ | als „Sicher halten“ zeigen (1) |
| Wiederholen vor Neuem | `buildQueue`: Lernen → fällig → neu | unverändert, nur sichtbar machen |

## 1. Heute: Reihenfolge sichtbar machen (Screen 1)

- Im Hero-Block eine Aufschlüsselung der Warteschlange: *Im Lernen festigen* ·
  *Sicher halten* · *Neu, nach den Wiederholungen*. Rein darstellend, aus `buildQueue`
  und `cardStatus` berechnet.
- Optional: Bremse für Neues. Liegt die 7-Tage-Prognose über einem Grenzwert,
  sinkt `newLeftToday` für heute auf 0 (Einstellung, Standard aus).

## 2. Einprägen und verketten (Screen 2)

Erweitert den vorhandenen Screen „Lies den Vers in Ruhe“ bei Sammlungen mit
mehreren Abschnitten:

1. Lesen (wie heute).
2. Pro neuem Abschnitt: laut sagen, bis er `k`-mal (Standard 3) ohne Fehler sitzt.
3. Kette von vorn: a, a–b, a–b–c … einmal ohne Hilfe.

**Zählt nicht für den Lernplan**, schreibt keine Wiederholungen. Danach geht es
normal mit Stufe 1 weiter. Nur Zustand im Speicher, keine neue Tabelle.

## 3. Antwortmodus „Aufsagen“ mit Spracherkennung (Screens 3–4)

- Läuft im Rezitier-Screen. *Entschieden 2026-12-11:* Aufsagen mit Sprache und
  Abhören dürfen Wiederholungen schreiben (Steckbrief 4.6 geändert). Einstellung
  *Ergebnis ins Lernen übernehmen*, Standard an. Reines Aufdecken ohne Sprache
  zählt weiter nicht für den Lernplan.
- Erkennung offline (z. B. Sherpa-ONNX, deutsches Modell), Wort-Abgleich nach
  Normalisierung (Groß/klein, Satzzeichen, alte Schreibweisen wie daß/dass).
- Pro Abschnitt ein Vorschlag: Abweichung, Hinweis oder Pause > 3 s davor →
  *Nochmal*, sonst *Gut*. Man kann jeden Vorschlag umschalten.
- „Übernehmen“ schreibt **eine Wiederholung auf die gerade aktive Karte** jedes
  Abschnitts, mit `answer_mode = "recite-voice"` und `durationMs` anteilig.
  **Nur fällige Karten werden gewertet** (entschieden 2026-12-11). Nicht fällige
  Abschnitte zeigt die Auswertung an, schreibt für sie aber nichts.

## 4. Übergänge (Screen 5)

Ein Übergang zwischen Abschnitt n und n+1 wird **nicht als eigene Karte**
geführt. Die Stufe-3-Karte von n+1 („Wie geht es weiter?“, Kontext = die zwei
vorherigen Abschnitte) prüft ihn bereits.

- Anzeige: In der Sammlungsansicht erscheint zwischen zwei Versen ein Hinweis,
  wenn die Stufe-3-Karte am Versanfang in 30 Tagen ≥ 2× „Nochmal“ bekam oder die
  Erkennung (3) dort Pausen gemessen hat.
- Hilfe: Bei schwachem Übergang bietet die App an, den Abschnitt in der nächsten
  Sitzung mitzunehmen (wie die vorhandene Rückhol-Hilfe `reactivate`).

## 5. Antwortmodus „Abhören“ (Screen 6) – erster Schritt

Ein Gerät, zum Weiterreichen: Die zuhörende Person sieht die Abschnitte und tippt
an, was nicht stimmte. Ergebnis wie in 3 (eine Wiederholung pro aktiver Karte,
`answer_mode = "partner"`).

- **Schritt 1:** nur ein Gerät, keine Verbindung zwischen Geräten, keine Konten.
- **Später:** Konten und Austausch mit einem Lernpartner. Zum Beispiel: Partner
  einladen, aus der Ferne abhören, Ergebnis landet beim Lernenden. Dafür braucht es
  eine eigene Planung, weil es den Grundsatz „nichts verlässt das Gerät“ und die
  Regeln für Kinderkonten berührt.

## 6. Ähnliche Stellen (Screen 7)

- Paare verwechselbarer Stellen (von Hand, später automatisch aus der Erkennung).
- Ansicht mit markierten Unterschieden und eigener Merkhilfe. Die Merkhilfe zeigt
  BibleZ beim Aufdecken beider Stellen an.
- **Keine eigene Karte, kein Export nach Anki.** Neue Tabelle
  `similar_pair (id, segment_a_id, segment_b_id, note, created_at)`, im Backup enthalten.

## 7. Buch-Modus (später)

Für ganze Bücher nach Andrew Davis: Sammlungen eines Buchs als Gruppe, mit einem
Rezitier-Durchgang „ganzes Buch“. Grenze heute: höchstens 60 Verse pro Sammlung.

## 8. Reihenfolge der Umsetzung

1. Antwortmodus Abhören auf einem Gerät (`answer_mode = "partner"`, nur fällige Karten)
2. Heute-Aufschlüsselung (nur UI)
3. Einprägen-Schritt (nur UI, kein Speicher)
4. Übergangs-Hinweis in der Sammlungsansicht (nur Auswertung vorhandener Reviews)
5. Ähnliche Stellen (neue Tabelle, Backup)
6. Später: Aufsagen mit Spracherkennung (Sprachmodell wird dann ausgewählt)
7. Später: Konten und Lernpartner über Geräte hinweg (eigenes Planungsdokument)

### Stand der Umsetzung (2026-12-11)

| Schritt | Code |
|---|---|
| 1 Abhören | Screen `#/partner/<id>` (`screens/Partner.tsx`), `applyRecitation` / `dueForRecitation` in `core/src/longtext.ts`, `saveReviews` (eine Transaktion). Gewertet wird nur, was in der heutigen Warteschlange steht und schon gelernt wurde; neue Abschnitte werden durch Abhören nicht eingeführt. Einstellung `countRecitation` (Standard an). |
| 2 Heute-Aufschlüsselung | `queueBreakdown`; Bremse für Neues als `Settings.newBrake` (0 = aus) in `buildQueue`, `Queue.braked` |
| 3 Einprägen | Screen `#/memorize/<id>`, angeboten im Lies-Screen und in der Sammlung; `chunksToMemorize` liefert die neuen Abschnitte, die die heutige Sitzung einführt. k = 3, nur Zustand im Speicher. |
| 4 Übergänge | `weakTransitions` (≥ 2× Nochmal in 30 Tagen auf der Stufe-3-Karte am Versanfang); Hilfe über `reactivate` (fällig in der nächsten Sitzung), nur wenn die Karte nicht ohnehin fällig ist |
| 5 Ähnliche Stellen | Tabelle `similar_pair` (Schema v5, `ON DELETE CASCADE` auf beide Abschnitte), `Snapshot.similarPairs`, im Backup (ältere Backups: leer); Screen `#/similar/<id>`, Wortvergleich `wordDiff`, Merkhilfe beim Aufdecken in der Lernkarte |

## 9. Offene Fragen

Keine im Moment.

Entschieden am 2026-12-11:
- Erster Schritt ist nur der Partnermodus (Abhören). Spracherkennung und die
  Wahl des Sprachmodells kommen später.
- Gewertet werden nur fällige Karten.
- Aufsagen und Abhören dürfen Wiederholungen schreiben (Steckbrief 4.6 geändert).
- `Review.answerMode` ist ergänzt (Schema v4, Spalte `review.answer_mode`,
  ältere Einträge und Backups gelten als `reveal`, Anki-Importe als `anki`).
