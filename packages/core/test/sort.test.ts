import { describe, expect, it } from "vitest";
import { biblePosition, progressLevel, shortlist, sortCollections, type CollectionProgress } from "../src";

const p = (title: string, o: { createdAt?: number; progress?: number[]; dueToday?: number; nextDue?: number | null } = {}): CollectionProgress => ({
  collection: { id: title, title, kind: "verse", translation: null, source: "custom", learnReference: true, createdAt: o.createdAt ?? 0, ankiDeckId: 1 },
  verses: (o.progress ?? [0]).map((progress, i) => ({ verseNumber: String(i + 1), stage: 1, progress, safe: false }) as CollectionProgress["verses"][number]),
  dueToday: o.dueToday ?? 0,
  newWaiting: 0,
  nextDue: o.nextDue ?? null,
  reference: null,
});
const titles = (l: CollectionProgress[]) => l.map((x) => x.collection.title);

describe("sorting the verse list", () => {
  it("finds the place in the Bible in German and English titles", () => {
    expect(biblePosition("1. Mose 1,1")).toEqual([0, 1, 1]);
    expect(biblePosition("John 3:16")).toEqual([42, 3, 16]);
    expect(biblePosition("5. Mose 31,6 💪")).toEqual([4, 31, 6]);
    expect(biblePosition("Psalm 23 & mehr")).toEqual([18, 23, 0]);
    expect(biblePosition("Zwei Wege zur Wahl")).toBeNull();
  });

  it("sorts by book, chapter and verse; titles without a book come last", () => {
    const list = [p("Röm 8,28"), p("Zwei Wege zur Wahl"), p("John 3:16"), p("Röm 8,1"), p("Matthäus 7"), p("Ps 23,1"), p("Genesis 1:1")];
    expect(titles(sortCollections(list, "bible"))).toEqual(["Genesis 1:1", "Ps 23,1", "Matthäus 7", "John 3:16", "Röm 8,1", "Röm 8,28", "Zwei Wege zur Wahl"]);
  });

  it("sorts alphabetically with numbers in order", () => {
    expect(titles(sortCollections([p("Röm 12"), p("Röm 2"), p("apg 1"), p("Matthäus 7")], "alpha"))).toEqual(["apg 1", "Matthäus 7", "Röm 2", "Röm 12"]);
  });

  it("sorts by progress (least learned first), due cards and age", () => {
    const list = [p("A", { progress: [1, 1], createdAt: 1 }), p("B", { progress: [0.2], dueToday: 3, createdAt: 3 }), p("C", { progress: [0.5, 0.7], nextDue: 5, createdAt: 2 })];
    expect(titles(sortCollections(list, "progress"))).toEqual(["B", "C", "A"]);
    expect(titles(sortCollections(list, "due"))).toEqual(["B", "C", "A"]);
    expect(titles(sortCollections(list, "recent"))).toEqual(["B", "C", "A"]);
  });
});

describe("shortlist for the sidebar", () => {
  const list = [p("A"), p("B", { dueToday: 1 }), p("C", { nextDue: 5 }), p("D", { dueToday: 4 })];

  it("takes the due collections first, then the next due", () => {
    expect(titles(shortlist(list, 3))).toEqual(["D", "B", "C"]);
    expect(titles(shortlist(list, 9))).toEqual(["D", "B", "C", "A"]);
  });

  it("always contains the open collection", () => {
    expect(titles(shortlist(list, 3, "A"))).toEqual(["D", "B", "A"]);
    expect(titles(shortlist(list, 3, "B"))).toEqual(["D", "B", "C"]);
  });

  it("names the steps of progress like the verse bars", () => {
    expect([1, 0.7, 0.3, 0].map(progressLevel)).toEqual(["safe", "almost", "learning", "fresh"]);
  });
});
