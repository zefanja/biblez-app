// Verse numbers before the context chunks (CardFace.contextVerses), like a printed Bible.
import { describe, expect, it } from "vitest";
import { cardFace, createCollection, emptySnapshot, segmentsOf, type Snapshot } from "../src";

function make(verses: { number: string; text: string }[], chunks: string[][], reciteLines = 2): Snapshot {
  const snap = emptySnapshot();
  const c = createCollection({ title: "Epheser 3,8-9", verses, chunks, reciteLines }, 0);
  snap.collections.push(c.collection);
  snap.segments.push(...c.segments);
  snap.cards.push(...c.cards);
  return snap;
}

const verses = [
  { number: "8", text: "mir, dem allergeringsten unter allen Heiligen, ist gegeben diese Gnade, unter den Heiden zu verkündigen den unausforschlichen Reichtum Christi" },
  { number: "9", text: "und zu erleuchten jedermann, welche da sei die Gemeinschaft des Geheimnisses," },
];
const chunks = [
  ["mir, dem allergeringsten unter allen Heiligen,", "ist gegeben diese Gnade,", "unter den Heiden zu verkündigen den unausforschlichen Reichtum Christi"],
  ["und zu erleuchten jedermann,", "welche da sei die Gemeinschaft des Geheimnisses,"],
];

const faceOf = (snap: Snapshot, index: number, stage = 3) => {
  const seg = segmentsOf(snap, snap.collections[0]!.id)[index]!;
  return cardFace(snap, snap.cards.find((c) => c.segmentId === seg.id && c.stage === stage)!);
};

describe("contextVerses", () => {
  it("marks a verse start and a verse continued from before", () => {
    const snap = make(verses, chunks);
    // 9b: context 8c (continued) and 9a (start)
    expect(faceOf(snap, 4).contextVerses).toEqual([{ verse: "8", continued: true }, { verse: "9", continued: false }]);
    // 8c: context 8a (start) and 8b (no number)
    expect(faceOf(snap, 2).contextVerses).toEqual([{ verse: "8", continued: false }, null]);
    // 9a: context 8b (continued) and 8c (no number)
    expect(faceOf(snap, 3).contextVerses).toEqual([{ verse: "8", continued: true }, null]);
    expect(faceOf(snap, 0).contextVerses).toEqual([]);
  });

  it("labels the answer with the letter inside a verse, with the number where a verse starts", () => {
    const snap = make(verses, chunks);
    expect(faceOf(snap, 2).answerLabels).toEqual(["c", "9a"]);
    expect(faceOf(snap, 4).answerLabels).toEqual(["b"]);
    expect(faceOf(snap, 3, 1).answerLabels).toEqual(["9a"]);
    expect(faceOf(snap, 1, 2).answerLabels).toEqual(["b"]);
  });

  it("shows no numbers for a single verse", () => {
    const snap = make([verses[0]!], [chunks[0]!]);
    expect(faceOf(snap, 2).contextVerses).toEqual([null, null]);
  });

  it("goes by the verse number, not by the part letter (imports)", () => {
    const snap = make(verses, chunks);
    for (const s of snap.segments) s.part = "a";
    expect(faceOf(snap, 4).contextVerses).toEqual([{ verse: "8", continued: true }, { verse: "9", continued: false }]);
    expect(faceOf(snap, 2).contextVerses).toEqual([{ verse: "8", continued: false }, null]);
  });
});
