// Bible passages: a longer text, adjust the chunks, memorize and chain, the three stages.
export const title = { de: "Ganze Bibeltexte lernen", en: "Learning whole passages" };

const copy = {
  de: {
    ref: "Röm 12,1-2",
    intro: { kicker: "BibleZ · Erste Schritte", title: "Ganze Bibeltexte lernen", text: "Längere Abschnitte einprägen, verketten und behalten.",
      voice: "Mit BibleZ lernst du nicht nur einzelne Verse, sondern auch längere Bibeltexte – bis hin zu ganzen Kapiteln. So geht’s." },
    steps: [
      { title: "Bibeltext eingeben", text: "Gib einfach einen Bereich ein, z. B. „Röm 12,1-2“ oder ein ganzes Kapitel wie „Ps 23“.",
        voice: "Tippe auf „Vers hinzufügen“ und gib einen Bereich ein – zum Beispiel Römer 12, Vers 1 bis 2. Auch ganze Kapitel wie Psalm 23 gehen." },
      { title: "Abschnitte prüfen", text: "BibleZ teilt den Text in kurze Abschnitte. Tippe auf einen Abschnitt, um ihn zu teilen – oder verbinde zwei.",
        voice: "BibleZ teilt den Text in kurze Abschnitte, die man gut am Stück sagen kann. Passt dir eine Grenze nicht, tippe auf den Abschnitt und dann auf das Wort, mit dem ein neuer Abschnitt beginnen soll. Mit „verbinden“ fügst du zwei Abschnitte wieder zusammen." },
      { title: "Weitere Einstellungen", text: "„Bibelstelle mitlernen“ übt auch die Stelle. „Abschnitte auf Stufe 3“ legt fest, wie viel du am Stück aufsagst.",
        voice: "Ganz unten kannst du die Bibelstelle mitlernen. Und du legst fest, wie viele Abschnitte du auf Stufe 3 am Stück aufsagst. Dann tippst du auf „Sammlung anlegen“." },
      { title: "Einprägen", text: "Bei längeren Texten bietet BibleZ an, die Abschnitte erst einzuprägen: laut sagen, verdecken, bis er sitzt.",
        voice: "Bei längeren Texten kannst du die Abschnitte zuerst einprägen. Sag den Abschnitt laut, verdecke ihn und sag ihn noch einmal. Wenn er dreimal ohne Fehler klappt, tippe auf „Sitzt“." },
      { title: "Verketten", text: "Danach sagst du die Kette von vorn – alle Abschnitte bis hierher am Stück, ohne hinzuschauen.",
        voice: "Nach jedem neuen Abschnitt sagst du die ganze Kette von vorn, ohne hinzuschauen. So wächst der Text Stück für Stück zusammen. Das Einprägen zählt nicht für deinen Lernplan – danach übst du wie gewohnt." },
      { title: "Drei Stufen", text: "Stufe 1: Wortenden fehlen. Stufe 2: nur Anfangsbuchstaben. Stufe 3: „Wie geht es weiter?“",
        voice: "Jeder Abschnitt durchläuft drei Stufen: Zuerst fehlen die Wortenden, dann siehst du nur noch die Anfangsbuchstaben, und auf Stufe 3 sagst du auf, wie es weitergeht. Die Punkte zeigen, wo du gerade stehst." },
      { title: "Rezitieren und Abhören", text: "„Rezitieren“: den ganzen Text aufsagen. „Abhören“: jemand anderes hört dich ab.",
        voice: "Mit „Rezitieren“ sagst du den ganzen Text am Stück auf. Und mit „Abhören“ kann dich jemand anderes abfragen – zum Beispiel in deiner Familie oder Kleingruppe." },
    ],
    outro: { kicker: "Als Nächstes", title: "Konto und Sync", text: "Deine Verse auf mehreren Geräten.",
      voice: "Im nächsten Video zeigen wir dir, wie du deine Verse mit einem Konto auf mehreren Geräten nutzt." },
  },
  en: {
    ref: "Rom 12:1-2",
    intro: { kicker: "BibleZ · Getting started", title: "Learning whole passages", text: "Memorize, chain and keep longer passages.",
      voice: "BibleZ isn’t just for single verses – you can learn longer passages too, all the way to whole chapters. Here’s how." },
    steps: [
      { title: "Enter a passage", text: "Simply enter a range such as “Rom 12:1-2”, or a whole chapter like “Ps 23”.",
        voice: "Tap “Add verse” and enter a range – for example Romans 12, verses 1 to 2. Whole chapters such as Psalm 23 work too." },
      { title: "Check the chunks", text: "BibleZ splits the text into short chunks. Tap a chunk to split it – or join two.",
        voice: "BibleZ splits the text into short chunks that are easy to say in one go. If you don’t like a break, tap the chunk and then the word where a new chunk should start. “Join” puts two chunks back together." },
      { title: "More options", text: "“Also learn the reference” practises the reference too. “Chunks on stage 3” sets how much you say in a row.",
        voice: "At the bottom you can also learn the reference. And you choose how many chunks you say in a row on stage 3. Then tap “Create collection”." },
      { title: "Memorize", text: "For longer texts BibleZ offers to memorize the chunks first: say it out loud, cover it, until it sits.",
        voice: "For longer texts you can memorize the chunks first. Say the chunk out loud, cover it and say it again. Once it works three times without mistakes, tap “Got it”." },
      { title: "Chain", text: "Then you say the chain from the start – every chunk so far in one go, without looking.",
        voice: "After each new chunk you say the whole chain from the start, without looking. That way the text grows together piece by piece. Memorizing doesn’t count for your learning plan – afterwards you practise as usual." },
      { title: "Three stages", text: "Stage 1: word endings missing. Stage 2: first letters only. Stage 3: “How does it continue?”",
        voice: "Every chunk goes through three stages: first the word endings are missing, then you only see the first letters, and on stage 3 you say how the text continues. The dots show where you are." },
      { title: "Recite and listen", text: "“Recite”: say the whole text. “Listen”: someone else listens and checks you.",
        voice: "With “Recite” you say the whole text in one go. And with “Listen”, someone else can check you – for example in your family or small group." },
    ],
    outro: { kicker: "Up next", title: "Account and sync", text: "Your verses on several devices.",
      voice: "In the next video we show you how to use your verses on several devices with an account." },
  },
};

export default async function passage(s) {
  const c = copy[s.lang];
  const { app, t } = s;
  const step = async (i) => s.caption({ step: `${s.lang === "de" ? "Schritt" : "Step"} ${i + 1}`, ...c.steps[i], index: i });
  const visible = (loc) => loc.locator("visible=true").first();
  const primary = () => app.locator("button.btn.primary:visible").last();

  await s.loadApp();
  await app.getByRole("button", { name: t("skip") }).click();
  await s.steps(c.steps.length);
  await s.page.evaluate((cc) => window.stage.card(cc), c.intro);
  await s.startRecording();
  await s.card(c.intro, 3000);
  await s.hideCard();

  await step(0);
  await s.tap(visible(app.getByRole("link", { name: t("addVerse") }).or(app.getByRole("button", { name: t("addVerse") }))));
  await s.type(app.getByLabel(t("reference")), c.ref);
  await s.voiced();

  await step(1);
  await s.wait(3000);
  await s.scroll(1, 260);
  await s.tap(app.locator(".chunk-main").nth(2));
  await s.wait(1500);
  await s.tap(app.locator(".word-chip:not([disabled])").nth(2), { after: 1500 });
  await s.tap(app.getByRole("button", { name: new RegExp(`${t("merge")}$`) }).nth(2), { after: 1500 });
  await s.voiced();

  await step(2);
  await s.scroll(1, 2000, 1600);
  await s.voiced(-1500);
  await s.tap(app.getByRole("button", { name: t("create") }));

  await step(3);
  await s.wait(2500);
  await s.tap(app.getByRole("button", { name: t("memorizeOffer") }));
  await s.wait(2500);
  await s.tap(app.getByRole("button", { name: t("memorizeHide") }), { after: 1800 });
  await s.tap(app.getByRole("button", { name: t("memorizeShow") }), { after: 1200 });
  for (let i = 0; i < 3; i++) await s.tap(primary(), { pause: 500, after: 1000 });
  await s.voiced();
  // second chunk, then the chain 1 → 2
  for (let i = 0; i < 3; i++) await s.tap(primary(), { pause: 450, after: 800 });
  await s.hidePointer();

  await step(4);
  await s.voiced(-1500);
  await s.tap(primary(), { after: 1200 });
  await s.tap(app.getByRole("button", { name: t("back") }));

  await step(5);
  await s.tap(visible(app.getByRole("link", { name: t("verses"), exact: true })));
  await s.tap(app.locator("a[href^='#/verse/']").first(), { after: 1000 });
  await s.scroll(1, 420, 1400);
  await s.hidePointer();
  await s.voiced();

  await step(6);
  await s.scroll(1, -420, 1200);
  await s.voiced(800);

  await s.card(c.outro, 3000);
}
