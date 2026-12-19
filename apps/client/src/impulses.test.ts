import { describe, expect, it } from "vitest";
import { CHURCH_EVERY, cleanRemote, dayNumber, impulseOfTheDay, type RemoteImpulse } from "./impulses";

const imp = (p: Partial<RemoteImpulse>): RemoteImpulse => ({ id: "x", kind: "tip", textDe: "", refDe: "", textEn: "", refEn: "", startsOn: null, endsOn: null, ...p });

/** The next local day (from 2026-12-01 on) whose day number gives the remainder r. */
function dayWith(r: number): Date {
  const d = new Date(2026, 11, 1, 12);
  while (dayNumber(d) % CHURCH_EVERY !== r) d.setDate(d.getDate() + 1);
  return d;
}

describe("impulse of the day", () => {
  it("without the church's impulses: the app's own rotation, one per day", () => {
    const d = new Date(2026, 11, 19, 8);
    const evening = new Date(2026, 11, 19, 23, 59);
    const next = new Date(2026, 11, 20, 0, 1);
    expect(impulseOfTheDay(d, 49, [], "de")).toEqual({ source: "app", index: dayNumber(d) % 49 });
    expect(impulseOfTheDay(evening, 49, [], "de")).toEqual(impulseOfTheDay(d, 49, [], "de"));
    expect(impulseOfTheDay(next, 49, [], "de")).not.toEqual(impulseOfTheDay(d, 49, [], "de"));
  });

  it("every third day one of the church's, in the app's language", () => {
    const church = [imp({ id: "a", kind: "enc", textDe: "Bleib dran!", textEn: "Keep going!" })];
    expect(impulseOfTheDay(dayWith(0), 49, church, "de")).toEqual({ source: "church", kind: "enc", text: "Bleib dran!", ref: "" });
    expect(impulseOfTheDay(dayWith(0), 49, church, "en")).toMatchObject({ text: "Keep going!" });
    expect(impulseOfTheDay(dayWith(1), 49, church, "de").source).toBe("app");
    expect(impulseOfTheDay(dayWith(2), 49, church, "de").source).toBe("app");
  });

  it("skips impulses without a text in the app's language or outside their dates", () => {
    const d = dayWith(0);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    expect(impulseOfTheDay(d, 49, [imp({ textEn: "English only" })], "de").source).toBe("app");
    expect(impulseOfTheDay(d, 49, [imp({ textDe: "Advent", startsOn: "2099-12-01" })], "de").source).toBe("app");
    expect(impulseOfTheDay(d, 49, [imp({ textDe: "vorbei", endsOn: "2020-01-01" })], "de").source).toBe("app");
    expect(impulseOfTheDay(d, 49, [imp({ textDe: "heute", startsOn: day, endsOn: day })], "de")).toMatchObject({ text: "heute" });
  });

  it("goes through all of the church's impulses", () => {
    const church = ["a", "b", "c"].map((id) => imp({ id, textDe: id }));
    const seen = new Set<string>();
    const d = dayWith(0);
    for (let i = 0; i < 9; i++, d.setDate(d.getDate() + CHURCH_EVERY)) {
      const s = impulseOfTheDay(d, 49, church, "de");
      if (s.source === "church") seen.add(s.text);
    }
    expect([...seen].sort()).toEqual(["a", "b", "c"]);
  });

  it("keeps only well-formed impulses from the server", () => {
    expect(cleanRemote(null)).toEqual([]);
    expect(
      cleanRemote([
        { id: "1", kind: "word", textDe: "Text", refDe: "Ps 1", startsOn: "2026-12-01", endsOn: "bad" },
        { id: "2", kind: "joke", textDe: "nein" },
        { id: "3", kind: "tip", textDe: "", textEn: "" },
        "nonsense",
      ]),
    ).toEqual([{ id: "1", kind: "word", textDe: "Text", refDe: "Ps 1", textEn: "", refEn: "", startsOn: "2026-12-01", endsOn: null }]);
  });
});
