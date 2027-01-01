import { describe, expect, it } from "vitest";
import { chunkVerse, firstLetters, gapText, joinTexts, maskLastLetters, mergeChunks, normalizeWord, parseVerses, SAMPLES, splitChunk, splitWords, wordCount, wordDiff } from "../src";

describe("hint stages", () => {
  it("masks the last letter like the Anki add-on", () => {
    expect(maskLastLetters("Also hat Gott die Welt geliebt,")).toBe("Als_ ha_ Got_ di_ Wel_ gelieb_,");
  });
  it("keeps first letters, Unicode-aware", () => {
    expect(firstLetters("Öl und Überfluss; Äpfel")).toBe("Ö u Ü; Ä");
  });
  it("shortens a third, then two thirds of the words, meaningful ones first", () => {
    const text = "Also hat Gott die Welt geliebt,";
    expect(gapText(text, 1)).toBe("Also hat G die Welt g,");
    expect(gapText(text, 2)).toBe("A hat G die W g,");
    // every word gets its turn over the rounds
    const hidden = new Set([0, 1, 2].flatMap((r) => gapText(text, 1, r).split(" ").flatMap((w, i) => (w.replace(",", "").length === 1 ? [i] : []))));
    expect(hidden.size).toBe(6);
  });
  it("always leaves a gap, and never only gaps in more than one word", () => {
    expect(gapText("Selah.", 1)).toBe("S.");
    expect(gapText("Fürchte dich", 1)).toBe("F dich");
    for (let r = 0; r < 5; r++) expect(gapText("Fürchte dich", 2, r)).toMatch(/^(F dich|Fürchte d)$/);
    expect(gapText("O", 2)).toBe("O");
  });
  it("counts words", () => {
    expect(wordCount("auf daß alle, die an ihn glauben,")).toBe(7);
  });
});

describe("chunkVerse", () => {
  it("splits John 3:16 (Luther 1912) into five short chunks", () => {
    expect(chunkVerse(SAMPLES[0]!.verses[0]!.text)).toEqual([
      "Also hat Gott die Welt geliebt,",
      "daß er seinen eingeborenen Sohn gab,",
      "auf daß alle, die an ihn glauben,",
      "nicht verloren werden,",
      "sondern das ewige Leben haben.",
    ]);
  });
  it("keeps every chunk short for all samples", () => {
    for (const sample of SAMPLES) {
      for (const verse of sample.verses) {
        const chunks = chunkVerse(verse.text);
        expect(chunks.join(" ")).toBe(verse.text);
        for (const c of chunks) expect(wordCount(c)).toBeLessThanOrEqual(9);
      }
    }
  });
  it("splits long clauses before a conjunction or preposition", () => {
    // closing single guillemets stay with their clause, punctuation after them too
    expect(chunkVerse("Nicht jeder, der zu mir sagt: ›Herr, Herr!‹, wird ins Himmelreich kommen, sondern nur der, der den Willen meines Vaters tut.").join(" | "))
      .toBe("Nicht jeder, der zu mir sagt: ›Herr, Herr!‹, | wird ins Himmelreich kommen, sondern nur der, | der den Willen meines Vaters tut.");
    expect(chunkVerse("Er erquicket meine Seele; er führet mich auf rechter Straße um seines Namens willen.")).toEqual([
      "Er erquicket meine Seele;",
      "er führet mich auf rechter Straße",
      "um seines Namens willen.",
    ]);
    expect(chunkVerse("Er weidet mich auf einer grünen Aue und führet mich zum frischen Wasser.")).toEqual([
      "Er weidet mich auf einer grünen Aue",
      "und führet mich zum frischen Wasser.",
    ]);
  });
  it("splits long clauses without punctuation", () => {
    const chunks = chunkVerse("eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn");
    expect(chunks.length).toBe(2);
  });
  it("merges a tiny trailing clause", () => {
    expect(chunkVerse("Der Herr segne dich und behüte dich. Amen.")).toEqual(["Der Herr segne dich und behüte dich. Amen."]);
  });
});

describe("parseVerses", () => {
  it("detects inline and superscript verse numbers", () => {
    expect(parseVerses("1 Im Anfang war das Wort. 2 Dasselbe war im Anfang bei Gott.")).toEqual([
      { number: "1", text: "Im Anfang war das Wort." },
      { number: "2", text: "Dasselbe war im Anfang bei Gott." },
    ]);
    expect(parseVerses("¹Im Anfang war das Wort. ²Dasselbe").map((v) => v.number)).toEqual(["1", "2"]);
  });
  it("treats text without numbers as one verse", () => {
    expect(parseVerses("Seid allezeit fröhlich")).toEqual([{ number: "1", text: "Seid allezeit fröhlich" }]);
  });
});

describe("manual chunk edits", () => {
  const chunks = ["Also hat Gott die Welt geliebt,", "daß er seinen eingeborenen Sohn gab,"];
  it("merges two chunks", () => {
    expect(mergeChunks(chunks, 0)).toEqual(["Also hat Gott die Welt geliebt, daß er seinen eingeborenen Sohn gab,"]);
    expect(mergeChunks(chunks, 1)).toBe(chunks);
  });
  it("splits before a word", () => {
    expect(splitChunk(chunks, 0, 3)).toEqual(["Also hat Gott", "die Welt geliebt,", "daß er seinen eingeborenen Sohn gab,"]);
    expect(splitChunk(chunks, 0, 0)).toBe(chunks);
    expect(splitChunk(chunks, 0, 6)).toBe(chunks);
  });
  it("split and merge are inverse", () => {
    expect(mergeChunks(splitChunk(chunks, 1, 2), 1)).toEqual(chunks);
  });
});

// Psalm 23:1-3 with vowel points and accents
const PS23 = [
  "מִזְמ֥וֹר לְדָוִ֑ד יְהוָ֥ה רֹ֝עִ֗י לֹ֣א אֶחְסָֽר׃",
  "בִּנְא֣וֹת דֶּ֭שֶׁא יַרְבִּיצֵ֑נִי עַל־מֵ֖י מְנֻח֣וֹת יְנַהֲלֵֽנִי׃",
  "נַפְשִׁ֥י יְשׁוֹבֵ֑ב יַֽנְחֵ֥נִי בְמַעְגְּלֵי־צֶ֝֗דֶק לְמַ֣עַן שְׁמֽוֹ׃",
];
const noMarks = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "");

describe("Hebrew and other texts with combining marks", () => {
  it("counts words, not letters", () => {
    expect(wordCount(PS23[0]!)).toBe(6);
    expect(wordCount(PS23[1]!)).toBe(7); // the maqaf joins two words
  });
  it("masks whole letters with their vowels and accents", () => {
    expect(noMarks(firstLetters(PS23[0]!))).toBe("מ ל י ר ל א׃");
    expect(firstLetters(PS23[0]!).startsWith("מִ ")).toBe(true);
    expect(noMarks(maskLastLetters(PS23[0]!))).toBe("מזמו_ לדו_ יהו_ רע_ ל_ אחס_׃");
    // no vowel point left behind on a gap
    for (const v of PS23) expect(maskLastLetters(v)).not.toMatch(/[_\s]\p{M}/u);
  });
  it("gaps shorten words and leave the others untouched", () => {
    const words = PS23[0]!.split(" ");
    const shown = gapText(PS23[0]!, 1).split(" ");
    expect(shown).toHaveLength(words.length);
    expect(shown.filter((w, i) => w !== words[i])).toHaveLength(2);
  });
  it("decomposed letters give the same hints as composed ones", () => {
    const greek = "Ἐν ἀρχῇ ἦν ὁ λόγος, Öl";
    for (const f of [firstLetters, maskLastLetters, (s: string) => gapText(s, 2)])
      expect(f(greek.normalize("NFD")).normalize("NFC")).toBe(f(greek).normalize("NFC"));
  });
  it("finds verse numbers in running text, also next to direction marks", () => {
    const verses = PS23.map((text, i) => ({ number: String(i + 1), text }));
    expect(parseVerses(PS23.map((v, i) => `${i + 1} ${v}`).join(" "))).toEqual(verses);
    expect(parseVerses(PS23.map((v, i) => `\u200F${i + 1}\u200F ${v}`).join(" "))).toEqual(verses);
  });
  it("splits into short chunks, also at the end of a verse", () => {
    const text = PS23.join(" ");
    const chunks = chunkVerse(text);
    expect(chunks.join(" ")).toBe(text);
    for (const v of PS23) expect(chunks.some((c) => v.endsWith(c))).toBe(true);
    for (const c of chunks) expect(wordCount(c)).toBeLessThanOrEqual(9);
  });
});

describe("Arabic and Hindi", () => {
  const ARABIC = "لِأَنَّهُ هكَذَا أَحَبَّ اللهُ الْعَالَمَ حَتَّى بَذَلَ ابْنَهُ الْوَحِيدَ، لِكَيْ لاَ يَهْلِكَ كُلُّ مَنْ يُؤْمِنُ بِهِ، بَلْ تَكُونُ لَهُ الْحَيَاةُ الأَبَدِيَّةُ.";
  const HINDI = "यहोवा मेरा चरवाहा है, मुझे कुछ घटी न होगी। वह मुझे हरी हरी चराइयों में बैठाता है।";

  it("splits at their own punctuation", () => {
    const arabic = chunkVerse(ARABIC);
    expect(arabic.join(" ")).toBe(ARABIC);
    expect(arabic.slice(-2)).toEqual(["لِكَيْ لاَ يَهْلِكَ كُلُّ مَنْ يُؤْمِنُ بِهِ،", "بَلْ تَكُونُ لَهُ الْحَيَاةُ الأَبَدِيَّةُ."]);
    expect(chunkVerse(HINDI)).toEqual(["यहोवा मेरा चरवाहा है,", "मुझे कुछ घटी न होगी।", "वह मुझे हरी हरी चराइयों में बैठाता है।"]);
  });
  it("finds verse numbers in their own digits and keeps digits in the text", () => {
    expect(parseVerses(`١٦ ${ARABIC} ١٧ ${ARABIC}`)).toEqual([{ number: "16", text: ARABIC }, { number: "17", text: ARABIC }]);
    expect(parseVerses(`१ ${HINDI} २ ${HINDI}`)).toEqual([{ number: "1", text: HINDI }, { number: "2", text: HINDI }]);
    expect(parseVerses(`۱ ${ARABIC}\n۲ ${ARABIC}`).map((v) => v.number)).toEqual(["1", "2"]);
    expect(parseVerses("١ خَمْسَةُ ٥ أَرْغِفَةٍ.")).toEqual([{ number: "1", text: "خَمْسَةُ ٥ أَرْغِفَةٍ." }]);
  });
  it("does not cut joined consonants apart", () => {
    expect(firstLetters("क्योंकि परमेश्वर ने जगत से प्रेम रखा।")).toBe("क्यों प ने ज से प्रे र।");
    expect(maskLastLetters("परमेश्वर जगत्")).toBe("परमेश्व_ जग_");
  });
  it("compares words with their vowel signs, but without optional points", () => {
    expect(normalizeWord("में")).not.toBe(normalizeWord("मैं"));
    expect(normalizeWord("أَحَبَّ")).toBe(normalizeWord("أحب"));
  });
});

describe("scripts without spaces between words", () => {
  const TEXTS = {
    chinese: "神爱世人，甚至将他的独生子赐给他们，叫一切信他的，不至灭亡，反得永生。",
    chineseSpaces: "耶和华是我的牧者 我必不致缺乏",
    japanese: "神はそのひとり子を賜わったほどに、この世を愛して下さった。それは御子を信じる者がひとりも滅びないで、永遠の命を得るためである。",
    thai: "เพราะว่าพระเจ้าทรงรักโลก จนได้ทรงประทานพระบุตรองค์เดียวของพระองค์ เพื่อทุกคนที่วางใจในพระบุตรนั้นจะไม่พินาศ แต่มีชีวิตนิรันดร์",
  };
  it("finds the words", () => {
    expect(splitWords("神爱世人，甚至将他的独生子")).toEqual(["神爱世人，", "甚至", "将他的", "独生子"]);
    expect(splitWords("この世を愛して下さった。")).toEqual(["この世を", "愛して", "下さった。"]);
    expect(splitWords("พระเจ้าทรงรักโลก")).toEqual(["พระเจ้า", "ทรง", "รัก", "โลก"]);
    expect(splitWords("Also  hat 3,16\nGott")).toEqual(["Also", "hat", "3,16", "Gott"]);
  });
  it("marks the gaps, which no space would show", () => {
    expect(firstLetters("神爱世人，甚至")).toBe("神_，甚_");
    expect(maskLastLetters("神爱世人，甚至")).toBe("神爱世_，甚_");
    expect(firstLetters("พระเจ้าทรงรักโลก")).toBe("พ_ท_รั_โล_"); // vowels before the consonant stay with it
    expect(gapText("甚至将他的独生子", 1)).toBe("甚至将_独生子");
  });
  it("splits into short chunks that join to the same text", () => {
    for (const text of Object.values(TEXTS)) {
      const chunks = chunkVerse(text);
      expect(chunks.length).toBeGreaterThan(text.length > 20 ? 1 : 0);
      for (const c of chunks) expect(wordCount(c)).toBeLessThanOrEqual(9);
      expect(joinTexts(chunks)).toBe(text);
    }
  });
  it("splitting and merging by hand gives the text back", () => {
    for (const text of Object.values(TEXTS))
      for (let i = 1; i < splitWords(text).length; i++) {
        const parts = splitChunk([text], 0, i);
        expect(parts).toHaveLength(2);
        expect(mergeChunks(parts, 0)).toEqual([text]);
      }
  });
  it("finds verse numbers without spaces and punctuation", () => {
    const { chinese, thai } = TEXTS;
    const two = (text: string) => [{ number: "16", text }, { number: "17", text }];
    expect(parseVerses(`16${chinese}17${chinese}`)).toEqual(two(chinese));
    expect(parseVerses(`１６ ${chinese}\n１７ ${chinese}`)).toEqual(two(chinese));
    expect(parseVerses(`๑๖ ${thai} ๑๗ ${thai}`)).toEqual(two(thai));
    expect(parseVerses("1 하나님이 세상을 사랑하사 2 독생자를 주셨으니").map((v) => v.number)).toEqual(["1", "2"]);
    expect(parseVerses("1 Es gab 2 Brote").length).toBe(1);
    expect(parseVerses(`1 Am Anfang. 2${" ".repeat(25)}Und`).length).toBe(2);
  });
  it("keeps an opening quote with the words it opens", () => {
    expect(chunkVerse("彼得回答他说道：“主啊你有永生之道我们还归从谁呢”")[1]).toMatch(/^“主/);
  });
  it("compares words of similar passages", () => {
    const d = wordDiff("反得永生，甚至", "反得灭亡，甚至");
    expect(d.a.map((w) => [w.text, w.same, w.space])).toEqual([["反得", true, false], ["永生，", false, false], ["甚至", true, false]]);
  });
});
