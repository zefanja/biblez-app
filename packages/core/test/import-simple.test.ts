import { readFileSync } from "node:fs";
import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import {
  applyReview, buildQueue, cardFace, DEFAULT_SETTINGS, exportApkg, importAnkiPackage, initSchema, isReferenceCard, loadSnapshot,
  REF_NOTETYPE_ID, REFERENCE_STAGE, saveImport, SHORT_COLLECTION_SEGMENTS, SHORT_GROUP, simpleVerseNote, sqlJsDriver, type AnkiImportResult, type Snapshot,
} from "../src";

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
interface ExpectedCard { id: number; ord: number; frontShowsReference: boolean; revlog: { id: number; ease: number }[] }
interface ExpectedNote { id: number; guid: string; notetype: string; referenceField: string | null; cards: ExpectedCard[] }
interface ExpectedOther { id: number; guid: string; cards: { id: number; ord: number; template: string; reviews: number }[] }
const expected = JSON.parse(readFileSync(new URL("./fixtures/anki-simple-expected.json", import.meta.url), "utf8")) as {
  notes: ExpectedNote[]; oldAddonNotes: ExpectedOther[]; lpcgNotes: ExpectedOther[]; oldFields: string[]; oldTemplates: string[];
};
const verseNotes = expected.notes.filter((n) => n.referenceField);
// the last verse note is the same verse as the old add-on notes ("Römer 4,20 🙂"): merged, not converted
const mergedNote = verseNotes.at(-1)!;
const convertedNotes = verseNotes.filter((n) => n !== mergedNote);
const answered = (c: ExpectedCard | undefined) => (c ? c.revlog.filter((r) => r.ease > 0).length : 0);
const converted = (r: AnkiImportResult) => convertedNotes.map((n) => r.created.find((c) => c.collection.ankiSourceGuid === n.guid)!);

const snapshotOf = (r: AnkiImportResult): Snapshot => ({
  collections: r.created.map((c) => c.collection),
  segments: r.created.flatMap((c) => c.segments),
  cards: r.created.flatMap((c) => c.cards),
  reviews: [...r.reviews],
  similarPairs: [],
  ankiNotetypes: r.notetypes,
});

describe("Anki import of simple verse notes (front/back, Anki 26)", async () => {
  const SQL = await initSqlJs();
  const now = Date.now();
  const results: Record<string, AnkiImportResult> = {
    legacy: importAnkiPackage(SQL, fixture("anki-simple-legacy.apkg"), { now }),
    modern: importAnkiPackage(SQL, fixture("anki-simple-modern.apkg"), { now }),
  };

  it.each(["legacy", "modern"])("%s: converts every verse note and ignores the rest", (kind) => {
    const { report, created } = results[kind]!;
    expect(report.convertedNotes).toBe(convertedNotes.length);
    expect(report.mergedNotes).toBe(1);
    expect(report.lpcgLines).toBe(expected.lpcgNotes.length);
    expect(report.lpcgIncomplete).toEqual([{ title: "Psalm 23 (Lücke)", lines: [2, 4] }]);
    expect(report.ignoredNotes).toBe(expected.notes.length - verseNotes.length);
    expect(created.map((c) => c.collection.title)).toEqual([
      "Römer 4,20 🙂", "Joh 3,16", "Röm 8,28", "Ps 23,1", "Röm 12,1-2", "Mt 6,33", "5. Mose 31,6 💪", "Philipper 2,3+4", "Zwei Wege zur Wahl",
    ]);
    expect(converted(results[kind]!).every(Boolean)).toBe(true);
    // short collections (fewer than 5 chunks) are shown together as "single verses"
    for (const c of created) expect(c.collection.group ?? null).toBe(c.segments.length < SHORT_COLLECTION_SEGMENTS ? SHORT_GROUP : null);
    expect(report.shortCollections).toBe(created.filter((c) => c.segments.length < 5).length);
    expect(report.shortCollections).toBeGreaterThan(0);
    expect(report.collections.map((c) => c.group)).toEqual(created.map((c) => c.collection.group ?? null));
  });

  it("reads references with emojis, \"5. Mose\" and verses joined with \"+\"", () => {
    const [, , , , , , deut, phil] = results.modern!.created;
    expect(deut!.collection.kind).toBe("verse");
    expect(deut!.segments.map((s) => s.verseNumber)).toEqual(["6", "6"]);
    expect(phil!.collection.kind).toBe("passage");
    expect([...new Set(phil!.segments.map((s) => s.verseNumber))]).toEqual(["3", "4"]);
    expect(phil!.segments[0]!.text.startsWith("Tut nichts")).toBe(true);
  });

  it.each(["legacy", "modern"])("%s: maps the cards of an older add-on note type by their template, not by their name", (kind) => {
    const { created, reviews, notetypes } = results[kind]!;
    const rom4 = created[0]!;
    expect(rom4.segments.map((s) => s.verseNumber + s.part)).toEqual(["20a", "20b"]); // pasted without a verse number
    expect(rom4.segments[0]!.text).toBe("Er zweifelte nicht an der Verheißung Gottes durch Unglauben,");
    expect(notetypes).toHaveLength(1);
    expect(notetypes[0]!.fields).toEqual(expected.oldFields);
    expect(notetypes[0]!.templates.map((t) => t.name)).toEqual(expected.oldTemplates);
    // "Card 4" (ord 0) masks word endings: stage 1; "Card 1" (ord 3) shows only the context: stage 3
    const stageOf: Record<string, number> = { "Card 4": 1, "Card 2": 2, "Card 1": 3 };
    expected.oldAddonNotes.forEach((note, i) => {
      for (const c of note.cards) {
        const card = rom4.cards.find((k) => k.segmentId === rom4.segments[i]!.id && k.stage === stageOf[c.template])!;
        expect(card.ankiCardId).toBe(c.id);
        expect(reviews.filter((r) => r.cardId === card.id)).toHaveLength(c.reviews);
      }
    });
  });

  it.each(["legacy", "modern"])("%s: merges a simple note of the same verse into the add-on collection as its reference card", (kind) => {
    const { created, reviews } = results[kind]!;
    const rom4 = created[0]!;
    const refs = rom4.cards.filter(isReferenceCard);
    expect(refs).toHaveLength(1);
    expect(rom4.collection.ankiSourceGuid).toBe(mergedNote.guid);
    expect(reviews.filter((r) => r.cardId === refs[0]!.id)).toHaveLength(answered(mergedNote.cards[0]));
  });

  it.each(["legacy", "modern"])("%s: turns LPCG lines into one collection, history on stage 3", (kind) => {
    const { created, reviews } = results[kind]!;
    const ps1 = created.at(-1)!;
    expect(ps1.collection.ankiSourceGuid).toBe(expected.lpcgNotes[0]!.guid);
    expect(ps1.segments.map((s) => s.verseNumber + s.part)).toEqual(["1a", "1b", "2a", "2b"]);
    expect(ps1.segments.at(-1)!.text).toBe("und darüber nachdenkt Tag und Nacht.");
    ps1.segments.forEach((seg, i) => {
      const card = ps1.cards.find((k) => k.segmentId === seg.id && k.stage === 3)!;
      expect(reviews.filter((r) => r.cardId === card.id)).toHaveLength(expected.lpcgNotes[i]!.cards[0]!.reviews);
    });
    const existingGuids = new Set(expected.lpcgNotes.slice(0, 1).map((n) => n.guid));
    const again = importAnkiPackage(SQL, fixture(`anki-simple-${kind}.apkg`), { now, existingGuids });
    expect(again.created.some((c) => c.collection.title === "Zwei Wege zur Wahl")).toBe(false);
  });

  it("chunks the text like a new collection (no verse number, no reference, no HTML)", () => {
    const [john, rom8, , rom12] = converted(results.modern!);
    expect(john!.collection.kind).toBe("verse");
    expect(john!.segments.map((s) => s.verseNumber)).toEqual(john!.segments.map(() => "16"));
    expect(john!.segments.length).toBeGreaterThan(2);
    expect(john!.segments[0]!.text).toBe("Denn also hat Gott die Welt geliebt,");
    expect(rom8!.segments[0]!.text.startsWith("Wir wissen aber,")).toBe(true);
    expect(rom8!.segments.at(-1)!.text.endsWith("mitwirken.")).toBe(true);
    expect(rom12!.collection.kind).toBe("passage");
    expect([...new Set(rom12!.segments.map((s) => s.verseNumber))]).toEqual(["1", "2"]);
    expect(rom12!.segments.every((s) => !/[<>]/.test(s.text))).toBe(true);
  });

  it("gives every converted note a reference card with new Anki ids", () => {
    for (const { collection, cards } of converted(results.modern!)) {
      const refs = cards.filter(isReferenceCard);
      expect(refs).toHaveLength(1);
      expect(collection.ankiRefNoteId).toBeTypeOf("number");
      expect(collection.ankiRefGuid).not.toBe(collection.ankiSourceGuid);
    }
    const allAnkiIds = results.modern!.created.flatMap((c) => c.cards.map((k) => k.ankiCardId));
    expect(allAnkiIds.some((id) => expected.notes.some((n) => n.cards.some((c) => c.id === id)))).toBe(false);
  });

  it.each(["legacy", "modern"])("%s: reference → text history goes to stage 3 of every chunk, text → reference to the reference card", (kind) => {
    const { reviews } = results[kind]!;
    const created = converted(results[kind]!);
    convertedNotes.forEach((note, i) => {
      const { cards } = created[i]!;
      const toText = note.cards.find((c) => c.frontShowsReference);
      const toRef = note.cards.find((c) => !c.frontShowsReference);
      const ref = cards.find(isReferenceCard)!;
      expect(reviews.filter((r) => r.cardId === ref.id)).toHaveLength(answered(toRef));
      for (const c of cards.filter((k) => k.stage === 3)) expect(reviews.filter((r) => r.cardId === c.id)).toHaveLength(answered(toText));
      for (const c of cards.filter((k) => k.stage === 1 || k.stage === 2)) expect(reviews.filter((r) => r.cardId === c.id)).toHaveLength(0);
      const stage = (s: number) => cards.filter((k) => k.stage === s);
      if (answered(toText) > 0) {
        // the verse was studied: stage 3 active, lower stages rest, the reference card may start
        expect(stage(3).every((k) => k.unlockedAt !== null && k.retiredAt === null)).toBe(true);
        expect([...stage(1), ...stage(2)].every((k) => k.retiredAt !== null)).toBe(true);
        // resting since stage 3 began, not since the import (the progress chart reads this)
        const firstStage3 = Math.min(...reviews.filter((r) => stage(3).some((k) => k.id === r.cardId)).map((r) => r.reviewedAt));
        expect([...stage(1), ...stage(2)].every((k) => k.retiredAt === firstStage3)).toBe(true);
        expect(ref.unlockedAt).not.toBeNull();
      } else {
        expect(stage(1).every((k) => k.unlockedAt !== null && k.retiredAt === null)).toBe(true);
        expect(stage(3).every((k) => k.unlockedAt === null)).toBe(true);
        expect(ref.unlockedAt === null).toBe(answered(toRef) === 0);
      }
    });
    expect(reviews.every((r) => r.answerMode === "anki")).toBe(true);
  });

  it("does not convert the same notes twice", () => {
    const existingGuids = new Set([
      ...results.modern!.created.map((c) => c.collection.ankiSourceGuid!),
      ...results.modern!.created.flatMap((c) => c.segments.map((s) => s.ankiGuid).filter((g): g is string => !!g)),
    ]);
    expect(() => importAnkiPackage(SQL, fixture("anki-simple-modern.apkg"), { now, existingGuids })).toThrow("nothing_new");
  });

  it("stores, studies and exports with the reference note type; the export comes back with history", async () => {
    const db = sqlJsDriver(new SQL.Database());
    await initSchema(db);
    await saveImport(db, results.modern!.created, results.modern!.reviews, results.modern!.notetypes);
    const snap = await loadSnapshot(db);
    expect(snap.cards.filter((c) => c.stage === REFERENCE_STAGE)).toHaveLength(verseNotes.length);
    expect(snap.ankiNotetypes).toEqual(results.modern!.notetypes);
    expect(snap.collections.map((c) => c.group)).toEqual(results.modern!.created.map((c) => c.collection.group ?? null));
    expect(buildQueue(snap, now, DEFAULT_SETTINGS).now.length).toBeGreaterThan(0);

    const out = exportApkg(SQL, snap, { now });
    const exported = new SQL.Database((await import("fflate")).unzipSync(out.bytes)["collection.anki2"]);
    expect(exported.exec(`select count() from notes where mid = ${REF_NOTETYPE_ID}`)[0]!.values[0]![0]).toBe(verseNotes.length);
    // the older add-on note type keeps its shape, so Anki updates its notes instead of copying the note type
    const models = JSON.parse(exported.exec("select models from col")[0]!.values[0]![0] as string) as Record<string, { name: string; flds: { name: string }[]; tmpls: { name: string }[] }>;
    const bm = Object.values(models).filter((m) => m.name === "Bible Memorizer");
    expect(bm).toHaveLength(1);
    expect(bm[0]!.flds.map((f) => f.name)).toEqual(expected.oldFields);
    expect(bm[0]!.tmpls.map((t) => t.name)).toEqual(expected.oldTemplates);
    exported.close();

    const back = importAnkiPackage(SQL, out.bytes, { now });
    expect(back.report.convertedNotes).toBe(0);
    expect(back.created.map((c) => c.collection.title)).toEqual(snap.collections.map((c) => c.title));
    for (const c of back.created) {
      const original = snap.collections.find((o) => o.title === c.collection.title)!;
      expect(c.collection.ankiRefNoteId ?? null).toBe(original.ankiRefNoteId ?? null);
      expect(c.collection.ankiRefGuid ?? null).toBe(original.ankiRefGuid ?? null);
    }
    const refCount = (s: { cards: { id: string; stage: number }[]; reviews: { cardId: string }[] }) => {
      const ids = new Set(s.cards.filter((k) => k.stage === REFERENCE_STAGE).map((k) => k.id));
      return s.reviews.filter((r) => ids.has(r.cardId)).length;
    };
    expect(refCount({ cards: back.created.flatMap((c) => c.cards), reviews: back.reviews })).toBe(refCount(snap));
    expect(back.reviews).toHaveLength(snap.reviews.length);
  });

  it("asks the reference on the reference card and never on a day a chunk of the verse is studied", () => {
    const snap = snapshotOf(results.modern!);
    const ps = snap.collections.find((c) => c.title === "Ps 23,1")!;
    const ref = snap.cards.find((c) => isReferenceCard(c) && snap.segments.find((s) => s.id === c.segmentId)!.collectionId === ps.id)!;
    const face = cardFace(snap, ref);
    expect(face.prompt).toBe("Der HERR ist mein Hirte, mir wird nichts mangeln.");
    expect(face.answer).toBe("Ps 23,1");
    // far in the future everything is due: the chunks come first, the reference card waits
    const later = now + 400 * 86_400_000;
    const q = buildQueue(snap, later, DEFAULT_SETTINGS);
    const colOf = (id: string) => snap.segments.find((s) => s.id === id)!.collectionId;
    for (const s of q.now.filter((s) => isReferenceCard(s.card))) {
      expect(q.now.some((o) => !isReferenceCard(o.card) && colOf(o.card.segmentId) === colOf(s.card.segmentId))).toBe(false);
    }
    expect(q.now.some((s) => s.card.id === ref.id)).toBe(false);
    // once the chunks of the psalm are done for the day, the reference card still waits until tomorrow
    let t = later;
    for (const s of q.now.filter((s) => colOf(s.card.segmentId) === ps.id)) applyReview(snap, s.card.id, "good", (t += 5_000));
    expect(buildQueue(snap, t + 1000, DEFAULT_SETTINGS).now.some((s) => s.card.id === ref.id)).toBe(false);
  });

  it("recognises verse notes by their fields", () => {
    expect(simpleVerseNote({ Front: "John 3:16", Back: "For God so loved the world" })?.title).toBe("John 3:16");
    expect(simpleVerseNote({ Front: "Joh 3,16", Back: "Gott" })).toBeNull(); // too short to be a verse
    expect(simpleVerseNote({ Front: "Joh 3,16", Back: "Röm 8,28" })).toBeNull(); // two references
    expect(simpleVerseNote({ Text: "Denn also hat {{c1::Gott}} die Welt geliebt", Extra: "Joh 3,16" })).toBeNull(); // cloze
    expect(simpleVerseNote({ Front: "Ps 23", Back: "1 Der HERR ist mein Hirte, mir wird nichts mangeln.<br>2 Er weidet mich auf grüner Aue." })?.verses)
      .toEqual([{ number: "1", text: "Der HERR ist mein Hirte, mir wird nichts mangeln." }, { number: "2", text: "Er weidet mich auf grüner Aue." }]);
  });
});
