// Ported from app/js/formatter.js (Bible Memorizer web tool).
// Auto-Versformatter
// ---------------------
// Erkennt Versnummern im einkopierten Bibeltext und stellt sicher, dass jede
// Versnummer am Zeilenanfang steht. Das ist die zentrale UX-Funktion:
// Nutzer:innen kopieren oft aus YouVersion / die-Bibel.de / Bibelserver als
// Fließtext oder mit Hochstellungen, ohne dass die Versnummern auf eigenen
// Zeilen stehen.
//
// Erkannte Marker:
//   ¹ ² ³ …       Unicode-Hochstellungen      → IMMER als Versmarker behandelt
//   1 / 1. / 1)   normale Zahl mit/ohne Suffix → nur wenn Kontext klar nach
//                                                Vers aussieht (Satzzeichen
//                                                davor oder Zeilenanfang)
//
// Bewusst NICHT erkannt:
//   "1:3"               – Kapitel-Doppelpunkt-Vers-Referenz
//   "1. Mose 1"         – Buchname
//   "Es gab 5 Brote"    – Zahl mitten im Text ohne Satzzeichen davor
//
// Funktion ist idempotent.

import { CJK_CLOSE, CJK_END, CJK_OPEN, UNSPACED } from "./scripts";

const SUPERSCRIPT_DIGITS: Record<string, string> = {
  "\u2070": "0",
  "\u00B9": "1",
  "\u00B2": "2",
  "\u00B3": "3",
  "\u2074": "4",
  "\u2075": "5",
  "\u2076": "6",
  "\u2077": "7",
  "\u2078": "8",
  "\u2079": "9",
};

const SUPERSCRIPT_RE = /[\u2070\u00B9\u00B2\u00B3\u2074-\u2079]+/g;

// Satzzeichen, die plausibel ein Versende markieren.
// Bibelverse enden in ~99 % der Fälle auf eines davon.
// Wichtig: ":" steht NICHT in der Liste, weil "1:3" sonst zerschnitten würde
// (Kapitel-Vers-Notation).
const END_PUNCT = /[.!?,;"'»«”„‚›‹\u2018\u2019\u201C\u201D]/;

// Maximale plausible Versnummer (Psalm 119 hat 176).
const MAX_VERSE_NUM = 200;

// Schriften ohne Leerzeichen zwischen Wörtern: Die Versnummer klebt dort oft am Text
// („永生。17因为“), und Verse enden oft ohne Satzzeichen (ebenso im Koreanischen).
const START_RE = new RegExp(`^(\\d{1,3})(?:\\s+(?=[\\p{L}"„'(\\[\\u2018\\u201C»${CJK_OPEN}])|(?=[${UNSPACED}${CJK_OPEN}]))`, "u");
const UNSPACED_START_RE = new RegExp(`^\\s*["“‘]?[${UNSPACED}${CJK_OPEN}]`, "u");
const CJK_VERSE_END_RE = new RegExp(`[${CJK_END}${CJK_CLOSE}”’]`);
const NO_PUNCT_RE = new RegExp(`[${UNSPACED}\\p{sc=Hangul}]`, "u");

// Unsichtbare Schreibrichtungs-Zeichen, die beim Kopieren hebräischer Texte mitkommen
// und zwischen Versnummer und Text stehen können.
const BIDI_CONTROLS_RE = /[\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/g;

/** Die Null jeder unterstützten Schrift: arabisch, persisch, Devanagari, bengalisch, Thai, laotisch, birmanisch, Khmer, vollbreit. */
const ZEROS = [0x0660, 0x06f0, 0x0966, 0x09e6, 0x0e50, 0x0ed0, 0x1040, 0x17e0, 0xff10];
/** Alle Ziffern, für eine Zeichenklasse. */
export const DIGITS = `0-9${ZEROS.map((z) => `${String.fromCharCode(z)}-${String.fromCharCode(z + 9)}`).join("")}`;
const DIGITS_RE = new RegExp(`[${DIGITS}]`, "g");

/** Ziffern anderer Schriften als 0–9. Zeichen für Zeichen, damit Positionen im Ergebnis auch im Original gelten. */
export function asciiDigits(text: string): string {
  return text.replace(DIGITS_RE, (d) => {
    const zero = ZEROS.filter((z) => z <= d.charCodeAt(0)).pop();
    return zero === undefined ? d : String(d.charCodeAt(0) - zero);
  });
}

function normalizeSuperscripts(text: string): string {
  // Jede Hochzahl wird zu einem Newline + Ziffer(n) + Space.
  // Damit landen Hochstellungs-Versmarker garantiert auf eigener Zeile.
  return text.replace(SUPERSCRIPT_RE, (m) => {
    let digits = "";
    for (const ch of m) digits += SUPERSCRIPT_DIGITS[ch] ?? "";
    return `\n${digits} `;
  });
}

/**
 * Wandelt einen rohen Bibeltext in das Format um, das gen_notes erwartet.
 * Idempotent.
 */
export function autoFormatVerses(rawText: string): string {
  if (!rawText) return "";

  // 1) NBSP & Co. → normale Spaces
  let text = rawText.replace(BIDI_CONTROLS_RE, "").replace(/\u00A0/g, " ");

  // 2) Hochzahlen → Newline + Ziffer + Space (immer als Versmarker)
  text = normalizeSuperscripts(text);

  // 3) Normale Versnummern mitten im Text erkennen.
  text = splitNormalVerseNumbers(text);

  // 4) Zeilen normalisieren
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter((l) => l.length > 0)
    .join("\n");
}

function splitNormalVerseNumbers(text: string): string {
  // n+1-Heuristik: Wir kennen den Startvers (erste Zahl am Anfang des Texts)
  // und suchen dann gezielt die NÄCHSTE erwartete Versnummer (n+1, n+2, …).
  // Alle anderen Zahlen im Text (Fußnoten [1], "5 Brote", "Galater 1:3") werden
  // automatisch ignoriert, weil wir sie nicht gezielt suchen.
  //
  // Vorteile gegenüber "alle plausiblen Versmarker finden":
  //   - "[1]"-Fußnoten stören nicht (auch nicht "geboren.[2] 7 Darum")
  //   - "1:3"-Kapitelreferenzen stören nicht
  //   - Konflikt nur bei "Es gab 5 Brote", wenn gerade n+1 = 5 ist und das vor
  //     dem echten Versmarker 5 steht – seltener Edge-Case.

  // Gesucht wird in der Kopie mit 0–9, übernommen wird immer der Originaltext
  const plain = asciiDigits(text);

  // 1) Führende Whitespace überspringen
  let leadStart = 0;
  while (leadStart < text.length && /\s/.test(text[leadStart] ?? "")) leadStart++;

  // 2) Startvers am (getrimmten) Anfang erkennen
  const startMatch = plain
    .slice(leadStart)
    .match(START_RE);
  if (!startMatch) return text; // kein Verseinstieg → unverändert zurück

  const startNum = parseInt(startMatch[1] ?? "", 10);
  if (startNum < 1 || startNum > MAX_VERSE_NUM) return text;

  // 3) Iterativ n+1 suchen
  let result = `${startNum} `;
  let expected = startNum + 1;
  let pos = leadStart + startMatch[0].length;

  while (pos < text.length && expected <= MAX_VERSE_NUM) {
    const needle = String(expected);
    const found = findVerseMarker(plain, needle, pos);

    if (found === -1) {
      // expected nicht gefunden → Rest unverändert anhängen, fertig
      result += text.slice(pos);
      break;
    }

    // Whitespace direkt vor dem Marker (egal ob Space/Tab/Newline) wegtrimmen
    let endOfPrev = found - 1;
    while (endOfPrev >= pos && /\s/.test(text[endOfPrev] ?? "")) endOfPrev--;

    result += text.slice(pos, endOfPrev + 1);
    result += `\n${needle} `;

    pos = found + needle.length;
    // Whitespace direkt nach der Versnummer überspringen
    while (pos < text.length && /\s/.test(text[pos] ?? "")) pos++;
    expected++;
  }

  return result;
}

/**
 * Sucht das nächste Vorkommen von `needle` in `text` ab `start`, das als
 * Versmarker plausibel ist. Gibt -1 zurück, wenn keines gefunden.
 */
function findVerseMarker(text: string, needle: string, start: number): number {
  let searchFrom = start;
  while (searchFrom < text.length) {
    const idx = text.indexOf(needle, searchFrom);
    if (idx === -1) return -1;

    const charBefore = idx > 0 ? (text[idx - 1] ?? null) : null;
    const charAfter = text[idx + needle.length] ?? null;

    // (a) Nicht Teil einer größeren Zahl
    if (charBefore !== null && /\d/.test(charBefore)) {
      searchFrom = idx + needle.length;
      continue;
    }
    if (charAfter !== null && /\d/.test(charAfter)) {
      // z. B. expected=2, aber Text hat "25" → 2 ist Anfang von 25, kein Marker
      searchFrom = idx + 1;
      continue;
    }

    const after = text.slice(idx + needle.length);
    const unspaced = UNSPACED_START_RE.test(after);

    // (b) Davor und danach muss Whitespace stehen
    if (charBefore === null || !(/\s/.test(charBefore) || (unspaced && CJK_VERSE_END_RE.test(charBefore)))) {
      // z. B. "[1]" – "[" davor, kein Whitespace
      searchFrom = idx + 1;
      continue;
    }
    if (charAfter === null || !(/\s/.test(charAfter) || unspaced)) {
      // z. B. "1:3" – ":" danach, kein Whitespace
      searchFrom = idx + 1;
      continue;
    }

    // (c) Zeichen vor dem Whitespace muss Nicht-Wortzeichen sein
    //     (Satzzeichen, Klammer, Gedankenstrich, Newline oder String-Anfang).
    //     Damit fällt "Es gab 5 Brote" raus (vor " 5 " steht "b").
    let j = idx - 1;
    while (j >= 0 && (text[j] === " " || text[j] === "\t")) j--;
    const preceding = j >= 0 ? (text[j] ?? null) : null;
    if (preceding !== null && /[\p{L}\p{M}\p{N}]/u.test(preceding) && !NO_PUNCT_RE.test(preceding)) {
      searchFrom = idx + 1;
      continue;
    }

    // (d) Nach dem Whitespace muss ein Buchstabe oder öffnendes
    //     Anführungs-/Klammer-Zeichen kommen.
    if (
      !unspaced &&
      !/^\s+[\p{L}"„'(\[\u2018\u201C\u201E\u00BB\u00AB–—-]/u.test(after)
    ) {
      searchFrom = idx + 1;
      continue;
    }

    return idx;
  }
  return -1;
}

