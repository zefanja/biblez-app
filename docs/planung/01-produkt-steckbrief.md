# Bible Memorizer App – Produkt-Steckbrief

Status: **v0.5** (Planung abgeschlossen, Umsetzung begonnen) · Stand: 2026-12-12

Dieses Dokument hält die bisherigen Entscheidungen fest, leitet daraus das
Lernkonzept, das Datenmodell und den MVP-Umfang ab und listet die offenen Fragen.

---

## 0. Entscheidungen bisher

| # | Frage | Entscheidung |
|---|-------|--------------|
| E1 | Einzelverse oder ganze Kapitel? | **Beides**, der Nutzer entscheidet pro Sammlung |
| E2 | Allein oder in Gruppen? | **Allein**; Gruppen kommen später, das Datenmodell bereitet sie vor |
| E3 | Woher kommen die Bibeltexte? | **Nur frei verfügbare Übersetzungen** plus **eigene Texte einfügen** |
| E4 | Anki-Kompatibilität | **Export auf Knopfdruck, mit Lernverlauf** |
| E5 | Antwortmodus im MVP | **Aufdecken + selbst bewerten** |
| E6 | Bewertungsknöpfe | **Nur „Nochmal" / „Gut"** (in Anki: ease 1 / 3) |
| E7 | Sync zwischen Geräten | **Mit Konto** über den Server der Gemeinde, nur Änderungen (15); ohne Konto lokal + Backup als Datei |
| E8 | Wer programmiert? | **LLM (Claude)** → Stack, der sich in der Cloud automatisch testen lässt |
| E9 | Sprachen im MVP | **Deutsch + Englisch** (Oberfläche und Bibeltexte) |
| E10 | Bibelstelle mitlernen | **Ja**: bei Einzelversen immer, bei Abschnitten optional |
| E11 | Lizenz | Code gehört komplett dem Autor; Empfehlung **MIT**, siehe Abschnitt 12 |
| E12 | Kinder unter 16 | **Ja** → Datenschutz nach Abschnitt 13 |
| E13 | Stil | **Ruhig und freundlich** (siehe Abschnitt 14) |
| E14 | Startseite | **„Heute"**; Tabs: Heute · Verse · Einstellungen |
| E15 | Erster Start | Sofort lernen mit **Johannes 3,16**, ohne Einstellungen |
| E16 | Motivation | **Kein Streak**; Kennzahl „Sicher im Gedächtnis" |
| E17 | Name | **BibleZ** |
| E18 | Geld | Android und Web **kostenlos**; iOS siehe E27 |
| E19 | Abschnittslänge | **Kurze Abschnitte**, 3–7 Wörter (4.2) |
| E20 | Stufen | **Eine Stufe nach der anderen**, keine Geschwister am selben Tag (4.3) |
| E21 | Lizenz | **MIT** bestätigt |
| E22 | Dunkelmodus, Schriftgröße | **In v1** |
| E23 | Übersichtstabelle | **Entfällt** (keine Option beim Anlegen; Card 3 wird nie erzeugt) |
| E24 | Noch gesperrte Stufen im Export | als **neue** Karten (Anki führt sie nach seinen eigenen Regeln ein) |
| E25 | Konten | Admins legen Konten an; **optional Selbstregistrierung** mit E-Mail-Bestätigung (ab 16, pro Server einschaltbar, Standard aus; Stand 2026-12-19). Die App bleibt ohne Konto nutzbar (15) |
| E26 | Verwaltung | **Dashboard wie in Gemeinden:** Personen, Gruppen mit Leitung/Mitglied, Admins; selbst gehostet (15) |
| E28 | Mehrere Gemeinden | **Ein Server, eine Datenbank pro Gemeinde**, gewählt über die Adresse (`gemeinde-a.biblez.de`); jede Gemeinde hat ihr eigenes Dashboard und verwaltet sich selbst. Angelegt vom Betreiber per Befehl. Der Betreiber ist allein Verantwortlicher; die Admins der Gemeinden arbeiten in seinem Auftrag (Art. 29 DSGVO, Vereinbarung über die Kontoverwaltung pro Gemeinde). Stand 2026-12-20 (15) |
| E29 | Impulse für den Tag | **Mitgeliefert** und offline; dazu **eigene Impulse der Gemeinde** aus dem Dashboard, nur für Angemeldete, jeden dritten Tag einer davon. Stand 2026-12-19 (15) |
| E27 | iOS-Geschäftsmodell | **Nur iOS:** kostenloser Download, **14 Tage Testzeit**, vom Nutzer selbst gestartet über einen In-App-Kauf für 0 € (`de.biblez.app.trial14`, Vorgabe aus Apples Richtlinie 3.1.1), danach **einmaliger In-App-Kauf „Vollversion“** (`de.biblez.app.full`, geplant 6,99 €; trägt zu Entwicklung, Hosting, Servern und App-Store-Gebühren bei). Gesperrt sind dann nur Lernen, Rezitieren, Einprägen, Abhören und neue Verse; Lesen, Fortschritt, Export und Sync bleiben frei. Fehler bei StoreKit sperren nie. Kein eigener Server, kein Abo. Umsetzung: ENTWICKLUNG.md, „iOS: Testzeit und Vollversion“ |

---

## 1. Vision

> Bibelverse und ganze Abschnitte auswendig lernen, so einfach wie eine
> Wetter-App zu bedienen und so wirksam wie Anki mit FSRS. Die eigenen Daten
> kann man jederzeit mitnehmen.

**Ausdrücklich keine Ziele (vorerst):**
- Bibel-Lese-App, Kommentare oder Andachten
- Live-Sync mit Anki/AnkiWeb (dafür gibt es keine offizielle Schnittstelle)
- Geschützte Übersetzungen ohne Lizenz
- Werbung oder Tracking

---

## 2. Zielgruppen

| Persona | Beschreibung | Was sie braucht |
|---------|--------------|-----------------|
| **Einsteigerin „Lena"** | Will pro Woche einen Vers lernen, hat Anki nie benutzt | Ohne Anmeldung loslegen, einen Vers auswählen, in 2 Minuten das erste Erfolgserlebnis, tägliche Erinnerung |
| **Kapitel-Lerner „Markus"** | Lernt Psalm 23, Römer 8, die Bergpredigt | Lange Abschnitte bequem anlegen, Recite-Modus, Überblick über den Fortschritt pro Vers |
| **Anki-Umsteiger „Jonas"** | Nutzt das Plugin schon, will unterwegs am Handy lernen | Export (und später Import) mit Verlauf, FSRS-Einstellungen |
| **Schülerin „Mia" (12)** | Lernt Verse für Schule oder Jungschar | Große, klare Bedienung, keine Anmeldung, keine Daten, die das Gerät verlassen |

---

## 3. Begriffe (gemeinsame Sprache für Design und Code)

| Begriff | Bedeutung | Entspricht in Anki |
|---------|-----------|--------------------|
| **Sammlung** | Ein Vers oder ein Abschnitt (z. B. „Joh 3,16" oder „Psalm 23") mit Titel und Übersetzung | Deck bzw. Titel-Feld |
| **Abschnitt** (Segment) | Eine lernbare Einheit: ein Vers oder ein Versteil (7a, 7b …) | Notiz |
| **Kartentyp** | *Was* gefragt wird (Hilfestufe) | Kartenvorlage (Card 1–4) |
| **Antwortmodus** | *Wie* geantwortet wird (aufdecken, tippen, später sprechen) | gibt es in Anki nicht, nur in der App |
| **Karte** | Abschnitt × Kartentyp, die Einheit, die FSRS plant | Karte |
| **Wiederholung** | Ein Lernereignis (Zeitpunkt, Bewertung, Dauer, Modus) | revlog-Eintrag |

**Grundsatz:** Jede Einheit, die die App plant, entspricht genau einer
Anki-Karte. Neue Übungsformen kommen deshalb als neuer **Antwortmodus**
dazu, nicht als neue Karte. So bleibt der Export immer verlustfrei.

*Ausnahme (2026-12-12):* Die **Stellen-Karte** („Text → Welche Stelle?“, siehe 4.7)
ist eine eigene Karte. Sie gehört nicht zu einem Abschnitt, sondern zur
Sammlung, und ist in Anki eine eigene Notiz im Notiztyp „BibleZ Stelle“.
Die Regel „eine geplante Karte = eine Anki-Karte“ gilt also weiter.

---

## 4. Lernkonzept

### 4.1 Hilfestufen (aus dem Plugin übernommen)

| Stufe | Kartentyp | Vorderseite | Anki |
|-------|-----------|-------------|------|
| 1 | Lücken | Kontext + `Im A war das Wort` (ein Drittel gekürzt), nach „Gut“ zwei Drittel | Card 1 |
| 2 | Anfangsbuchstaben | Kontext + `I A w d W` | Card 2 |
| 3 | Nur Kontext / Stelle | Kontext (vorherige Verse) bzw. bei Einzelversen nur die Stelle | Card 4 |

**Lücken auf Stufe 1:** Das Plugin blendet nur die Wortenden aus (`Im Anfan_ wa_`).
Das lässt sich aus dem Wort selbst ergänzen, ohne den Vers zu kennen. Die App kürzt
stattdessen Wörter auf den Anfangsbuchstaben: zuerst ein Drittel (die sinntragenden),
nach „Gut“ zwei Drittel mit wechselnder Auswahl, nach „Nochmal“ wieder ein Drittel. Das
ist nur die Darstellung: Karte, Verlauf und Anki-Felder bleiben gleich, in Anki zeigt
Card 1 weiter die Wortenden.

Bei einer Sammlung mit **einem einzigen Vers** zeigt Stufe 3 nur Titel und
Stelle. Sie ist damit automatisch eine Karte „Stelle → Text". Dafür muss am
Notiztyp nichts geändert werden.

### 4.2 Kurze Abschnitte (Chunks)

- Verse werden automatisch in **kurze Abschnitte** geteilt: an Satzzeichen
  (`,` `;` `:` `.`), Ziel **3–7 Wörter**, höchstens etwa 8. Ein Abschnitt
  mit weniger als 3 Wörtern wird mit dem Nachbarn zusammengelegt.
- Beispiel Joh 3,16 (Luther 1912), 5 Abschnitte:
  a „Also hat Gott die Welt geliebt," · b „daß er seinen eingebornen Sohn gab," ·
  c „auf daß alle, die an ihn glauben," · d „nicht verloren werden," ·
  e „sondern das ewige Leben haben."
- Der Nutzer kann die Teilung vor dem Anlegen anpassen (Abschnitte trennen oder zusammenlegen).
- Jeder Abschnitt ist eine Anki-Notiz (`verse_part` a, b, c …). Als Kontext
  zeigt die Vorderseite die bis zu N vorherigen Abschnitte; auf Stufe 3
  („Wie geht es weiter?“) sagt man N Abschnitte am Stück auf (Felder `front`
  und `back`, wie „Lines to recite“ im Plugin). N ist pro Sammlung
  einstellbar (1–5, Standard 2): beim Hinzufügen, in der Sammlung und als
  Vorgabe in den Einstellungen. Der Anki-Import liest N aus den Feldern.

### 4.3 Eine Stufe nach der anderen

- **Pro Abschnitt ist immer genau eine Stufe aktiv.** Geschwisterkarten
  (derselbe Abschnitt, andere Stufe) kommen nie am selben Tag.
- Neue Abschnitte beginnen auf Stufe 1. Am ersten Tag gibt es also nur
  Stufe 1. „Nochmal" holt die Karte in derselben Sitzung zurück.
- **Aufstieg:** Erreicht die Karte auf Stufe *n* eine Stabilität von
  **≥ 7 Tagen** (≈ 2–3 erfolgreiche Wiederholungen), wird Stufe *n+1*
  freigeschaltet und ab dem nächsten Tag fällig.
- **Die alte Stufe ruht** (wird in Anki als *ausgesetzt*/suspended
  exportiert). Das hält die Zahl der Wiederholungen niedrig. Jede Karte
  behält ihren eigenen FSRS-Verlauf, das Modell bleibt also sauber.
- **Kein automatisches Zurückstufen.** Wenn auf der höheren Stufe zweimal
  hintereinander „Nochmal" gedrückt wird, bietet die App an, die vorherige
  Stufe als Hilfe zurückzuholen.
- **„Sicher im Gedächtnis":** Der Vers ist auf Stufe 3 angekommen, und alle
  seine Abschnitte haben dort eine Stabilität ≥ 21 Tage (wie die Schwelle
  „mature" im Plugin).
- Die Oberfläche zeigt pro Vers nur „Stufe 2 von 3" und eine
  Fortschrittsanzeige, keine einzelnen Karten.
- Im „Anki-Modus" (Einstellung für Fortgeschrittene) sind alle Stufen sofort aktiv.

### 4.4 FSRS

- Bibliothek: [`ts-fsrs`](https://github.com/open-spaced-repetition/ts-fsrs)
  (die offizielle TypeScript-Umsetzung).
- Startet mit Standardparametern; Zielquote (Desired Retention) einstellbar,
  Standard 0,9.
- Später: Parameter pro Nutzer optimieren (fsrs-rs als WASM), sobald
  genug Wiederholungen (≈ 400+) vorliegen.
- Tageslimit für neue Abschnitte (Standard: 5) und eine Vorschau, wie viele
  Wiederholungen in den nächsten 7 Tagen anstehen.

### 4.5 Antwortmodi

| Modus | MVP | Bewertung |
|-------|-----|-----------|
| **Aufdecken + selbst bewerten** | ✅ | Zwei Knöpfe: **Nochmal** / **Gut** |
| Anfangsbuchstaben tippen | später | Nutzer bewertet weiterhin selbst; das Tippen ist nur eine Hilfe |
| Wörter ordnen | später | Nutzer bewertet selbst |
| Laut aufsagen (Spracherkennung) | später | Vorschlag *Nochmal*/*Gut* pro Abschnitt aus der Erkennung, vom Nutzer umschaltbar |
| Abhören (Partner) | ✅ (ein Gerät) | Die zuhörende Person markiert, was nicht stimmte; daraus *Nochmal*/*Gut* pro Abschnitt |

Mit nur zwei Knöpfen bleibt FSRS voll funktionsfähig. Im Anki-Export
erscheinen die Bewertungen als ease 1 (Again) und 3 (Good).

### 4.6 Recite-Modus

Wird aus dem Plugin übernommen: Der Abschnitt wird Vers für Vers aufgedeckt,
die Hilfestufe richtet sich nach dem Lernstand. Reines Aufdecken hat **keinen
Einfluss auf die Planung** (wie bisher).

*Geändert am 2026-12-11:* Wird mit Spracherkennung aufgesagt oder abgehört
(Antwortmodi `recite-voice` und `partner`, siehe 4.5), darf das Ergebnis
Wiederholungen schreiben: eine pro Abschnitt, auf die gerade aktive Karte,
und nur, wenn diese Karte fällig ist. Es entstehen keine neuen Karten.
Erster Schritt ist das Abhören; Spracherkennung folgt später. Details: `02-lernmodell-lange-texte.md`.

### 4.7 Stellen-Karte und einfache Karten aus Anki

*Entschieden am 2026-12-12.*

**Stellen-Karte („Text → Welche Stelle?“):**
- Eine Karte pro Sammlung. Vorderseite: der ganze Text, Rückseite: die Stelle.
- Jeder **Einzelvers** bekommt sie (Abschnitte mit mehreren Versen vorerst
  nicht; aus Anki umgewandelte einfache Karten immer).
- Sie steht außerhalb der Hilfestufen und wird freigeschaltet, wenn **alle
  Abschnitte Stufe 3 erreicht haben** (ab dem nächsten Tag, wie eine Stufe).
  Im Anki-Modus ist sie sofort aktiv.
- Sie zeigt den ganzen Text und würde damit die Antwort verraten. Deshalb
  kommt sie **nur an Tagen, an denen kein Abschnitt dieser Sammlung geübt
  wird oder wurde**.
- Abhören und Rezitieren bewerten sie nie.
- Antwortmodus: Aufdecken und selbst bewerten. Später denkbar: Stelle tippen.
- Anki: eigener Notiztyp „BibleZ Stelle“ (Felder `text`, `reference`,
  `title`, `id`), eine Vorlage, feste ID. Beim Re-Import wird die Notiz am
  Titel der Sammlung wiedererkannt und behält IDs und Verlauf.
- Technik: gespeichert als Karte mit `stage = 0` am ersten Abschnitt der
  Sammlung; Notiz-ID und GUID stehen an der Sammlung (`anki_ref_note_id`, `anki_ref_guid`).

**Einfache Karten aus Anki (Vorder-/Rückseite):**
- Erkannt wird jede Notiz, bei der **genau ein Feld eine Bibelstelle** ist
  (Stellen-Parser, höchstens 40 Zeichen, Zusätze in Klammern wie „(Luther)“
  und Emojis als Merkhilfe werden ignoriert – der Titel behält das Emoji) und
  ein anderes Feld mindestens drei Wörter Text enthält. Der Parser kennt auch
  „5. Mose“, „Phil 2,3+4“, „Ps 22.23“ und Teilverse wie „Mt 5,37a“.
  Lückentext-Notizen (Cloze) werden nicht umgewandelt.
- Der Text wird **umgewandelt wie eine neu angelegte Sammlung**: Versnummer
  vorne und eine Stelle in Klammern hinten entfernt, Abschnitte, Anfangsbuchstaben,
  Wortenden. Bei Bereichen (z. B. „Röm 12,1-2“) mit Versnummern im Text
  entsteht ein Abschnitt mit mehreren Versen.
- Die Richtung jeder Anki-Karte ergibt sich aus ihrer Vorlage (welches Feld
  die Vorderseite zeigt):
  - **Stelle → Text:** Der Verlauf geht auf die **Stufe-3-Karte jedes
    Abschnitts** über. Stufe 3 ist dann aktiv, Stufe 1 und 2 ruhen. So behält
    ein bekannter Vers seinen Rhythmus, und neue Abschnitts-Karten überschwemmen
    nicht den ersten Tag.
  - **Text → Stelle:** Der Verlauf geht auf die **Stellen-Karte** über, die
    dann sofort aktiv ist.
  - Ohne Verlauf beginnt der Vers ganz normal auf Stufe 1.
- **Kein 1:1-Export** (mit dem Nutzer so vereinbart): BibleZ exportiert
  Abschnitts-Notizen („Bible Memorizer“) und eine Stellen-Notiz mit neuen
  IDs. Die ursprüngliche Notiz wird nicht wieder geschrieben; wer zurück
  nach Anki geht, löscht die alten einfachen Notizen dort selbst.
- Die GUID der ursprünglichen Notiz wird gespeichert (`anki_source_guid`),
  damit ein zweiter Import sie nicht noch einmal umwandelt.
- **Doppelte Verse:** Gibt es in derselben Datei schon eine Bible-Memorizer-
  Sammlung derselben Stelle, wird die einfache Notiz nicht umgewandelt, sondern
  dort zusammengeführt: ihr Verlauf „Text → Stelle“ geht auf die Stellen-Karte
  dieser Sammlung.
- Umgewandelte Sammlungen bekommen den Bible-Memorizer-Notiztyp des Nutzers
  (falls die Datei einen hat), damit beim Export kein zweiter entsteht.

**Gedichtkarten aus „Lyrics/Poetry Cloze Generator“ (LPCG):**
- Notizen mit gleichem Titel und Autor werden nach „Sequence“ sortiert zu
  einer Sammlung zusammengesetzt. Jede Zeile (erste Zeile des Feldes „Line“)
  wird ein Abschnitt; eine Versnummer am Zeilenanfang beginnt einen neuen Vers.
- Der Verlauf einer Zeile geht auf die Stufe-3-Karte ihres Abschnitts.
- Kein 1:1-Export, wie bei den einfachen Karten.
- **Unvollständige Gedichte werden nicht übernommen** (mit dem Nutzer so
  vereinbart): Ist „Sequence“ einer Gruppe nicht lückenlos 1…n, passen die
  Abschnitte nicht zusammen. Der Importdialog nennt sie mit ihren Zeilen.
- Redaktionelle Markierungen wie die ´…` der NGÜ bleiben im Text (gewünscht).

**Notiztyp-Layout aus Anki:** Ältere Versionen des Bible-Memorizer-Add-ons
haben eine andere Feldreihenfolge und andere Vorlagennamen (z. B. „Card 4“ an
ord 0 mit den Wortenden). Der Import ordnet die Karten deshalb nach dem
Inhalt der Vorlage zu (Wortenden → Stufe 1, Anfangsbuchstaben → Stufe 2,
Tabelle, nur Kontext → Stufe 3) und speichert das Layout (Felder, Vorlagen,
CSS, Sortierfeld; Tabelle `anki_notetype`, Schema v9). Der Export schreibt
genau dieses Layout, sonst legt Anki beim Import einen zweiten Notiztyp
„Bible Memorizer+“ an und meldet die Notizen als Konflikt.

**Kurze Sammlungen → „Einzelne Lernverse“:** Sammlungen mit weniger als fünf
Abschnitten aus einem Import kommen in die Gruppe „Einzelne Lernverse“
(engl. „Single verses“; `collection.grp = 'short'`, Schema v10). Sie bleiben
eigene Sammlungen (eigene Stellen-Karte, eigene Anki-Notizen, kein Kontext
über Versgrenzen hinweg auf Stufe 3); die Versliste zeigt sie nur gemeinsam
in einer aufklappbaren Karte. In der Sammlung lässt sich das umschalten.
Der Anki-Export ändert sich dadurch nicht.

**Sortierung der Versliste:** Neueste (Standard), Bibel (Buch, Kapitel, Vers;
deutsche und englische Buchnamen, Titel ohne Buch am Ende), A–Z, Fortschritt
(am wenigsten gelernt zuerst), Fällig (meiste fällige Karten zuerst). Die Wahl
wird gespeichert und gilt auch innerhalb der Gruppe.

---

## 5. Bibeltexte

### 5.1 Mitgelieferte, frei verfügbare Übersetzungen ✅

| Sprache | Übersetzung | Status |
|---------|-------------|--------|
| DE | Luther 1912 | ✅ eingebunden |
| DE | Schlachter 1951 | ❌ entfernt: nicht gemeinfrei (© 1951 Genfer Bibelgesellschaft, bei eBible.org unter CC BY 4.0, andere Quellen nennen nur nicht-kommerzielle Weitergabe) |
| DE | Elberfelder 1905 (unrevidiert) | ✅ eingebunden |
| DE | NeÜ (Neue evangelistische Übersetzung) | ❌ **nicht frei**: urheberrechtlich geschützt (K.-H. Vanheiden). Kostenlos lesbar, aber Einbau nur mit Erlaubnis. Pipeline ist vorbereitet. |
| EN | King James Version | ✅ eingebunden (UK: Crown Copyright) |
| EN | Berean Standard Bible | ✅ eingebunden – moderne, verbreitete Übersetzung, seit 2023 gemeinfrei |
| EN | World English Bible | ✅ eingebunden |

NIV, ESV, NLT, Luther 2017, Elberfelder (revidiert), Schlachter 2000, NGÜ, Hoffnung für alle:
alle geschützt, nur mit Lizenz.

Technik: `pnpm bibles` lädt die Quellen (fester Commit, SHA-256), wandelt
sie um und erzeugt pro Übersetzung eine Datei je Buch (~70 KB gz). Die App
lädt nur das benötigte Buch. Offen: Für die nativen Apps sind alle fünf
Übersetzungen zusammen ~25 MB unkomprimiert – dort besser komprimiert
ausliefern oder bei Bedarf herunterladen.

### 5.2 Sammlung anlegen

1. **Stelle eingeben:** „Joh 3,16", „Ps 23", „Röm 8,28-39", „Mt 5-7",
   „John 3:16". ✅ Parser für deutsche und englische Buchnamen/Abkürzungen
   (Loccumer Richtlinien bzw. SBL), höchstens 60 Verse pro Sammlung.
2. **Eigenen Text einfügen:** Der vorhandene Auto-Formatter
   (`app/js/formatter.js`) erkennt die Versnummern.
3. **Lange Verse** schlägt die App zur Teilung an Satzzeichen vor; der Nutzer
   kann das anpassen.

Nach dem Anlegen (Lies-Screen, `introductionPlan` in `core/src/longtext.ts`): Kommt alles heute
dran, zwei- bis dreimal laut lesen. Lange Texte einmal ganz lesen, laut nur die Abschnitte
von heute. Ist das Tageslimit verbraucht, sagt der Screen, wann der Text beginnt.

### 5.3 Regeln

- Eigene Texte bleiben privat. Teilen nur als Datei, und der Nutzer ist
  verantwortlich für die Rechte.
- Öffentliches Teilen (später) nur für Sammlungen aus freien Übersetzungen.
- Wechsel der Übersetzung = neue Sammlung (bewusst einfach; die Versnummerierung
  unterscheidet sich teilweise zwischen Übersetzungen).

---

## 6. Anki-Export mit Lernverlauf

### 6.1 Abbildung

| App | Anki (`collection.anki2`, Schema v11) |
|-----|---------------------------------------|
| Sammlung | Deck `Bible Memorizer::<Titel>` |
| Abschnitt | Notiz vom Typ „Bible Memorizer" (10 Felder, unverändert) |
| Karte | Karte (ord 0–3 = Card 1–4) |
| FSRS-Zustand | `cards.type/queue/due/ivl/reps/lapses` + `cards.data` = `{"s":…, "d":…}` |
| Wiederholung | `revlog` (id = Zeitstempel in ms, ease 1–4, ivl, time in ms, type) |
| Noch nicht freigeschaltete Karte | neue Karte (type 0) |
| Stellen-Karte (4.7) | eigene Notiz vom Typ „BibleZ Stelle“ (ord 0) im Deck der Sammlung |

Die HTML-Felder (`table`, `front`, `back`, `first_letters` …) werden **erst
beim Export** aus den Daten erzeugt. In der App liegen nur strukturierte Daten.

### 6.2 Regeln, damit wiederholter Export keine Duplikate erzeugt

- Jede Notiz bekommt beim Anlegen eine **stabile GUID**; Notiz- und Karten-IDs
  werden einmal vergeben und gespeichert.
- Der Notiztyp „Bible Memorizer" bekommt eine **feste ID**, damit Anki ihn
  wiedererkennt und keine Kopien wie „Bible Memorizer-1a2b" anlegt.
- **Grenze, die wir offen kommunizieren:** Anki überschreibt beim erneuten
  Import den Lernstand vorhandener Karten nicht. Der Export ist eine
  *Übergabe* („ab jetzt in Anki weiterlernen") oder ein Import in ein leeres
  Profil, kein fortlaufender Sync.

### 6.3 Technischer Test 1: Ergebnis ✅ (Anki 26.09.4)

Geprüft mit `tools/anki_verify.py`: Export von 25 Abschnitten mit 30 Tagen
simuliertem Lernverlauf (392 Wiederholungen), Import in eine frische
Sammlung mit FSRS.

- Alle Notizen, Karten und Wiederholungen kommen an; Decks `BibleZ::<Titel>`.
- FSRS-Zustand wird aus `cards.data` übernommen (`s`, `d`, `dr`, `decay`, `lrt`),
  Stabilität und Schwierigkeit stimmen auf 0,01 genau.
- Fälligkeiten: Review-Karten als Tag relativ zu `col.crt`; der Importer
  rechnet sie korrekt auf die Ziel-Sammlung um. Lernkarten als Unix-Zeit.
- Ruhende Stufen kommen als *ausgesetzt* an; keine Card-3-Karten.
- Anki's Datenbank-Check ändert keine Karte.
- Erneuter Import erzeugt keine Duplikate und keinen zweiten Notiztyp.
- Gefundener und behobener Fehler: revlog-IDs müssen chronologisch vergeben
  werden (sonst verschieben sich Zeitstempel).

Ursprüngliche Fragen:

- Liest das aktuelle Anki (Desktop, AnkiDroid, AnkiMobile) mit
  eingeschaltetem FSRS `cards.data` aus einem Legacy-apkg, oder rechnet es
  den Zustand aus dem revlog neu?
- Wie werden Fälligkeitsdaten von Review-Karten (`due` = Tage seit
  `col.crt`) beim Import umgerechnet?
- Welche Werte erwartet Anki im revlog für `factor` und `type` bei FSRS?
- Lernschritte: Die App plant rein mit FSRS, auch kurzfristig. Wie sieht ein
  importierter Lernstand in Anki aus, wenn dort Lernschritte eingestellt sind?

---

## 7. Datenmodell (Entwurf)

```
translation   (id, name, language, license, versification, source_url)
collection    (id, title, kind[verse|passage], translation_id?, source[bundled|custom],
               learn_reference, anki_ref_note_id?, anki_ref_guid?, anki_source_guid?,
               anki_deck_id, owner_id, created_at, updated_at, deleted_at)
segment       (id, collection_id, position, verse_number, part_letter, text,
               anki_note_id, anki_guid, updated_at, deleted_at)
card          (id, segment_id, card_type[1..4], anki_card_id, unlocked_at,
               -- stage 0 = Stellen-Karte der Sammlung (am ersten Abschnitt), siehe 4.7
               -- Cache, jederzeit aus review berechenbar:
               state, due, stability, difficulty, reps, lapses, last_review)
review        (id[ULID], card_id, reviewed_at, rating[1..4], answer_mode,
               duration_ms, device_id)            -- nur anhängen, nie ändern
               -- answer_mode: reveal | type-initials | order-words |
               --              recite-voice | partner | anki (aus Anki importiert)
fsrs_config   (version, params[], desired_retention, updated_at)
```

**Wichtig für die Architektur:** `review` ist ein Protokoll, an das nur
angehängt wird. Der Kartenzustand ist eine Ableitung davon. Daraus folgt:
- Anki-Export mit vollständigem Verlauf ist trivial.
- Sync zwischen Geräten ist nahezu konfliktfrei: Wiederholungen
  zusammenführen und Zustand neu berechnen.
- Neue FSRS-Parameter oder ein Bugfix im Planer lassen sich durch Neuberechnung
  rückwirkend anwenden.
- `owner_id` ist von Anfang an vorhanden, damit Gruppen (E2) später ohne
  Umbau möglich sind.

---

## 8. Architektur (entschieden)

```
monorepo (pnpm)
├── packages/core      TypeScript, ohne Abhängigkeit von UI oder Plattform
│   ├── parse/         Formatter, Segmentierung (Intl.Segmenter), Stellen-Parser
│   ├── cards/         Erzeugung der Kartentypen (Port von gen_notes)
│   ├── scheduler/     ts-fsrs + Freischaltregeln + Tageslimits
│   ├── store/         Repository-Schnittstelle (SQLite)
│   └── anki/          apkg-Export (Port von app/js/apkg.js, + revlog)
├── apps/client        eine Oberfläche für Web, iOS und Android
└── tools/bibles       Import der freien Übersetzungen in ein kompaktes Format
```

- **TypeScript + React + Vite**, als Web-App/PWA, mit **Capacitor** für
  iOS und Android. Eine Codebasis, ein DOM.
- **Begründung (E8):** Claude kann die Web-Version in der Cloud-Umgebung
  bauen und mit Playwright automatisch testen. Native Simulatoren gibt es dort
  nicht. Je dünner die native Schicht, desto mehr lässt sich automatisch
  prüfen. React und Capacitor sind außerdem sehr verbreitet und gut dokumentiert.
- **Offline zuerst**, lokale SQLite-Datenbank: im Web per wa-sqlite/OPFS,
  auf dem Handy per Capacitor-SQLite-Plugin, hinter derselben
  Repository-Schnittstelle.
- Native Funktionen über Capacitor: lokale Benachrichtigungen,
  Teilen-Menü (Export an AnkiDroid/AnkiMobile), Dateizugriff für Backups.
- Tests: `core` mit Vitest (Logik, FSRS, Export), Oberfläche mit Playwright,
  Anki-Kompatibilität mit dem Python-Paket `anki` (Import ohne Oberfläche in CI).
- Die Lern-App braucht keinen Server. Optional gibt es einen selbst gehosteten
  **Kontoserver** (`apps/server`, Node + SQLite) mit Verwaltungs-Dashboard
  (`apps/admin`), siehe 15.

---

## 9. Umfang

### MVP (v1.0)
- [x] Sammlung anlegen: Stelle aus freier Übersetzung **oder** eigener Text
- [x] Lernen mit Stufen 1–3, eine Stufe nach der anderen
- [x] Antwortmodus Aufdecken (Anfangsbuchstaben tippen: später, siehe 4.5)
- [x] FSRS mit Standardparametern, Zielquote und Tageslimit einstellbar
- [x] Startseite „Heute": fällige Wiederholungen, neue Verse, Fortschritt
- [x] Recite-Modus
- [x] **Anki-Export mit Verlauf**
- [x] Backup/Restore als Datei
- [x] Oberfläche DE/EN, Dunkelmodus, Schriftgröße
- [x] Lokale tägliche Erinnerung (iOS/Android)

Über den Plan hinaus in 1.0: Anki-Import, Konten und Sync, Gruppen, FSRS-Optimierung,
mehrere Profile, Abhören.

### Später
Anfangsbuchstaben tippen ·
Spracherkennung · Vorlesen (Audio) · Wörter ordnen · Sammlungen teilen ·
Gruppen und Klassen · weitere Sprachen · Homescreen-Widgets

---

## 10. Offene Fragen

Erledigt in Runde 4: Look passt; kurze Abschnitte und eine Stufe nach der
anderen (4.2, 4.3); Lizenz MIT; Dunkelmodus und Schriftgröße in v1.

Noch offen: Schwellenwerte (7 Tage für den Aufstieg, 21 Tage für „sicher")
mit echten Lerndaten überprüfen.

---

## 11. Stand und nächste Schritte

**Erledigt (Stand 2026-11-20):**
- [x] Technischer Test 1: Anki-Export mit Lernverlauf (siehe 6.3)
- [x] `packages/core`: Abschnitte, Stufen-Engine, FSRS, Export, SQLite-Store, Backup (24 Tests)
- [x] `apps/client`: erste lauffähige Web-Version – erster Start mit Joh 3,16,
      Lernen (Nochmal/Gut), Heute, Meine Verse, Vers hinzufügen (Vorschläge +
      eigener Text), Rezitieren, Einstellungen, Anki-Export, Backup,
      Dunkelmodus, Schriftgröße, DE/EN; Browser-Test grün
- [x] Abschnitte vor dem Anlegen anpassen (teilen per Wort, verbinden)
- Lernschritte für neue Karten: **1 Min. → 10 Min.** (wie Anki). Karten im
  10-Minuten-Schritt kommen am Ende der Runde wieder.
- Reihenfolge: **Wiederholungen gemischt** (für den Tag stabil), neue
  Abschnitte in Textreihenfolge.

- [x] Freie Übersetzungen (6) + Stellenangaben-Parser + Vorschläge (15 bekannte Stellen)
- [x] Import aus Anki (Bible-Memorizer-Karten mit Lernverlauf), Rundweg zurück nach Anki ohne Duplikate
- [x] Einfache Verskarten (Stelle / Vers) aus Anki umwandeln, Stellen-Karte „Text → Stelle“ (4.7)
- [x] LPCG-Gedichtkarten, ältere Bible-Memorizer-Notiztypen (Layout bleibt beim Export erhalten) (4.7)
- [x] Kurze Sammlungen als „Einzelne Lernverse“ gruppiert, Versliste sortierbar (4.7)

- [x] Kontoserver + Verwaltungs-Dashboard: Konten nur durch Admins, Einrichtungscode, Gruppen mit Leitung, Protokoll (15)
- [x] Anmeldung in der App (optional, Einstellungen → Konto), auch Einrichten mit Code; Token statt Cookie (15)

**Als Nächstes:**
1. NeÜ: Erlaubnis anfragen (optional)
2. Capacitor: ~~Android-Projekt~~ ✅, ~~App-Icon~~ ✅, ~~Teilen-Menü~~ ✅, ~~Release-Signatur~~ ✅; ~~SQLite-Plugin~~ ✅, ~~lokale Erinnerung~~ ✅ (nur an Tagen mit Fälligem); offen: iOS
3. PWA: Offline-Cache (Service Worker), installierbar
4. Test mit 5 Personen aus der Zielgruppe

## 12. Lizenz (Empfehlung)

- **Code: MIT.** Einfach, keine Konflikte mit den App Stores, Beiträge von
  anderen sind unkompliziert, ts-fsrs und sql.js sind ebenfalls MIT.
- Copyleft (GPL/AGPL) verhindert **keine** Kopien in den Stores. Es
  verlangt nur, dass der Quellcode offengelegt wird. Für Store-Apps
  erschwert es dagegen Beiträge von anderen: Ohne Zustimmung aller
  Beitragenden (CLA) oder eine App-Store-Ausnahme darfst du deren Code nicht
  selbst im App Store veröffentlichen.
- **Den Namen und das Logo schützen** (nicht unter die Code-Lizenz stellen,
  Markenhinweis im README). Das verhindert verwechselbare Kopien wirksamer als
  jede Code-Lizenz.
- Falls später ein Sync-Server dazukommt und kein geschlossener gehosteter
  Klon entstehen soll: nur den Server unter **AGPLv3** stellen.
- Bibeltexte haben ihre eigenen Lizenzen; sie sind von der Code-Lizenz
  getrennt (eigene `LICENSE`-Datei pro Übersetzung).
- Frühere Versionen bleiben unter GPLv3; ab dem Wechsel gilt die neue Lizenz.
  (Keine Rechtsberatung.)

## 13. Datenschutz und Kinder (E12)

- **v1 erhebt keine personenbezogenen Daten:** keine Konten, kein Tracking,
  keine Analyse- oder Werbe-SDKs, alles bleibt lokal auf dem Gerät.
  Damit sind DSGVO Art. 8 und COPPA praktisch erledigt.
- Absturzberichte höchstens per Opt-in, ohne Drittanbieter-SDK.
- Externe Links (Lizenzen, Spenden) hinter einer einfachen „Eltern-Hürde"
  oder ganz weglassen.
- Store: Altersfreigabe 4+ bzw. „Jeder". Die Apple-Kategorie „Kinder" erst
  einmal **nicht** wählen (strengere Prüfung, Einschränkungen bei Links),
  aber die Regeln trotzdem einhalten.
- **Sync später:** Konten für Kinder brauchen die Zustimmung der Eltern
  (Deutschland: unter 16; USA: unter 13). Alternative ohne personenbezogene
  Daten: anonymer Sync-Code oder QR-Code statt E-Mail-Konto.
- **Konten (15):** Die App selbst bleibt ohne Konto nutzbar. Konten gibt es nur
  auf einem selbst gehosteten Server der Gemeinde, angelegt von deren Admins oder,
  wenn der Betreiber es einschaltet, per Selbstregistrierung **nur ab 16 Jahren**
  (bestätigt per Häkchen; Jüngere weiterhin über einen Admin mit Einwilligung der
  Eltern). Dafür ist die E-Mail-Adresse Pflicht.
  Gespeichert wird so wenig wie möglich: Name, Benutzername, E-Mail nur optional
  (bei Kindern weglassen), keine Fotos, kein Geburtsdatum. Bei Minderjährigen
  bestätigt der Admin die Einwilligung der Eltern (Zeitpunkt und wer wird
  gespeichert). Verantwortlich im Sinne der DSGVO ist dann die Gemeinde, die den
  Server betreibt.
- **Sync (15):** Nur angemeldet liegen die Lerndaten (Verse, Lernstand,
  Wiederholungen, Lerneinstellungen) zusätzlich auf dem Server der Gemeinde, pro
  Konto getrennt. Sie werden mit dem Konto gelöscht. Admins sehen sie im Dashboard nicht.

## 14. Gestaltung (Prototyp v0.1)

Prototyp: Design-Canvas „BibleZ Prototyp" (6 Screens, der erste Start ist klickbar).

| Token | Wert | Verwendung |
|-------|------|------------|
| Grund | `#F6F5F1` | Hintergrund |
| Fläche | `#FFFFFF`, Rand `#E4E2DB` | Karten |
| Akzent | `#2C6A63` (tiefes Petrol) | Hauptknöpfe, Fortschritt, Antworttext |
| Akzent hell | `#E3EFEC` | Hinweise, Zweitknöpfe |
| Text | `#1E2321`, gedämpft `#5E6662` | |
| Warnung | `#FBEBDD` / `#8A4B12` | „fällig", Export-Hinweis |
| Oberflächenschrift | Figtree | freundlich, gut lesbar |
| Bibeltext | Literata (Serif) | für langes Lesen gemacht, ruhig |

Grundsätze: große Touch-Flächen (≥ 44 px, Hauptknöpfe 56 px), eine
Hauptaktion pro Screen, keine Emojis, kein Druck (kein Streak, keine roten
Zähler), Bibeltext immer in Serifenschrift.

## 15. Konten und Verwaltung (E25, E26)

Erster Baustein für Gruppen (E2) und Sync (E7). Stand 2026-12-12.

**Grundsätze**
- Konten legt ein Admin im Dashboard an. **Optional (Stand 2026-12-19):** Hat der
  Server einen SMTP-Zugang, gibt es „Passwort vergessen“ per E-Mail-Link, und mit
  `BIBLEZ_SIGNUP=on` können sich Personen ab 16 selbst registrieren: Name,
  Benutzername, E-Mail, Passwort → Bestätigungslink (48 h) → erst dann Anmeldung.
  Unbestätigte Registrierungen verfallen. Neue Konten sind Mitglieder ohne Gruppe;
  Admins sehen sie als „unbestätigt“ und können sie von Hand bestätigen.
  **Einladungs-Mails:** Legt ein Admin oder Gruppenadmin ein Konto mit E-Mail-Adresse
  an (oder erzeugt einen neuen Code), kann er den Einrichtungscode per E-Mail
  schicken; der Link darin füllt Benutzername und Code aus. Wer sich damit
  einrichtet, hat seine Adresse zugleich bestätigt. Der Code bleibt für den Admin
  sichtbar (drucken/weitergeben geht weiterhin).
- Der Admin sieht nie ein Passwort. Er bekommt einen **Einrichtungscode**
  (z. B. `K7QM-4XPA-R2VD`, 14 Tage gültig, einmal nutzbar), gibt ihn weiter
  (kopieren oder als Zugangskarte drucken), und die Person wählt damit ihr
  eigenes Passwort. Passwort vergessen → Admin setzt den Zugang zurück → neuer Code.
- Der erste Admin entsteht beim ersten Start des Servers; sein Code steht im Log.

**Mehrere Gemeinden auf einem Server (E28)**
- Statt eines eigenen Servers pro Gemeinde kann ein Betreiber mehrere Gemeinden bedienen:
  jede unter ihrer eigenen Adresse, mit eigener Datenbank-Datei, eigenem Dashboard, eigenen
  Admins und Einstellungen (Name, Selbstregistrierung, Datenschutz-Link). Daten zweier
  Gemeinden liegen nie in derselben Datei; ein Konto gilt nur in seiner Gemeinde.
- Bewusst **keine** gemeinsame Datenbank mit „Organisationen“: kein Filter kann vergessen
  werden, Sicherung, Umzug und Löschung einer Gemeinde sind eine Datei. Gemeindeübergreifende
  Funktionen (ein Login für mehrere Gemeinden) gibt es damit nicht.

**Modell (wie in Gemeinde-Verwaltungen)**

```
user        (id, username, display_name, email?, role[admin|groupadmin|member], minor,
             parental_consent_at?, note, password_hash?, disabled_at?, last_login_at,
             last_active_at, …)
grp         (id, name, description)
membership  (group_id, user_id, role[leader|member])
setup_code  (user_id, code_hash, expires_at)     -- nur der Hash
session     (token_hash, user_id, expires_at)    -- nur der Hash
audit_log   (at, actor, action, target, detail)  -- wer hat was geändert
```

- Status einer Person ergibt sich: **wartet auf Einrichtung** (noch kein
  Passwort), **E-Mail unbestätigt** (selbst registriert, Link noch nicht geöffnet),
  **aktiv**, **deaktiviert**.
- **Admin** verwaltet alles. **Gruppenadmin** verwaltet die Gruppen, die er
  leitet, und deren Mitglieder (keine anderen Personen, keine Admins).
  **Leitung** einer Gruppe sieht ihre Gruppe (nur lesend). **Mitglied** verwaltet
  das eigene Konto (Passwort).
- Der letzte aktive Admin kann nicht entfernt, deaktiviert oder herabgestuft werden.

**Dashboard (`/admin`)**: Übersicht (Kennzahlen, Hinweise auf abgelaufene Codes
und Personen ohne Gruppe, letzte Änderungen) · Personen (Suche, Filter nach
Status und Gruppe, anlegen, bearbeiten, Zugang zurücksetzen, deaktivieren,
löschen) · Gruppen (anlegen, Mitglieder und Rollen) · Protokoll · Mein Konto.

**Anmeldung in der App**
- Die App bleibt ohne Konto voll nutzbar; nichts fragt nach einer Anmeldung.
  Das Konto steht unter Einstellungen → Konto und ist ausdrücklich „optional“.
- Anmelden mit Benutzername + Passwort oder erstmals mit dem Einrichtungscode;
  wo der Server es anbietet, auch „Neues Konto erstellen“ und „Passwort vergessen?“.
  Die Server-Adresse ist in der Web-App schon eingetragen, in den nativen Apps
  gibt man sie ein.
- Abmelden lässt alle Lerndaten auf dem Gerät. Setzt die Gemeinde den Zugang
  zurück oder deaktiviert das Konto, ist man beim nächsten Start abgemeldet
  (mit Hinweis). Offline bleibt man angemeldet.
- „Verwalten“ öffnet das Dashboard (Passwort ändern).

**Sync der Lerndaten (7)**
- Angemeldet gleicht die App Verse, Lernstand, Wiederholungen und
  Lerneinstellungen mit dem Server ab: beim Start, kurz nach jeder Änderung, beim
  Zurückkehren in die App und auf Knopfdruck („Jetzt abgleichen“).
- **So wenig Daten wie möglich:** Es gehen nur geänderte Zeilen über die Leitung,
  ohne Feldnamen, größere Pakete komprimiert. Eine gelöschte Sammlung ist ein
  einziger Eintrag. Ein neues Gerät bekommt nur den aktuellen Stand.
- Wiederholungen werden nur angehängt, deshalb gehen keine verloren. Sonst gewinnt
  die neueste Änderung.
- Haben Konto und Gerät bei der ersten Anmeldung beide schon Verse, wählt man:
  „Beides behalten“ oder „Nur die Daten aus dem Konto“.
- Abmelden beendet den Abgleich; die Daten bleiben auf dem Gerät.

**Impulse der Gemeinde (E29)**
- Die App bringt ihre Impulse für den Tag mit (Bibelworte, Lerntipps, Ermutigungen) und
  zeigt sie auch offline und ohne Konto.
- Admins einer Gemeinde legen im Dashboard eigene Impulse an: Art, Text auf Deutsch
  und/oder Englisch (eine Sprache reicht), bei Bibelworten die Stelle, optional ein
  Zeitraum, ein- und ausblendbar. Bibelworte als Freitext: nur Übersetzungen, die
  gemeinfrei sind oder die die Gemeinde verwenden darf (5.1); das Dashboard weist darauf hin.
- **Nur mit Konto:** Die App holt sie vom Server der eigenen Gemeinde, beim Start und
  nach der Anmeldung (sonst höchstens alle 6 Stunden), und nur, wenn sich etwas geändert
  hat. Ohne Konto fragt sie nie danach (13). Nach dem Abmelden verschwinden sie.
- An jedem dritten Tag zeigt die App einen Impuls der Gemeinde (sofern es einen in
  ihrer Sprache für heute gibt), an den anderen Tagen die mitgelieferten.

**Noch offen**
- Was Gruppenleitungen sehen dürfen (z. B. Fortschritt ihrer Gruppe) – erst mit
  Sync und nur mit Zustimmung der Mitglieder.
- Gemeinsame Sammlungen für eine Gruppe („Monatsvers“).
- Lizenz des Servers: MIT wie der Rest oder AGPLv3 (siehe 12).
