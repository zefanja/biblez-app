// Single verses: add a verse by reference, choose a translation, own texts, the verse list.
export const title = { de: "Einzelne Verse hinzufügen", en: "Adding single verses" };

const copy = {
  de: {
    ref: "Röm 8,28", ownTitle: "Römer 12,2", translation: "elb1905",
    intro: { kicker: "BibleZ · Erste Schritte", title: "Einzelne Verse hinzufügen", text: "Bibelstelle eingeben, Übersetzung wählen, loslegen.",
      voice: "In diesem Video zeigen wir dir, wie du einen Bibelvers zu BibleZ hinzufügst." },
    steps: [
      { title: "Vers hinzufügen", text: "Auf der Startseite oder unter „Verse“ tippst du auf „Vers hinzufügen“.",
        voice: "Tippe auf der Startseite auf „Vers hinzufügen“. Den Knopf findest du auch unter „Verse“." },
      { title: "Bibelstelle eingeben", text: "Wähle einen Vorschlag oder tippe die Stelle ein – Abkürzungen wie „Röm 8,28“ gehen.",
        voice: "Unten siehst du Vorschläge für bekannte Verse. Du kannst aber auch jede Stelle selbst eintippen, zum Beispiel Römer 8,28. Abkürzungen versteht BibleZ." },
      { title: "Übersetzung wählen", text: "BibleZ bringt freie Übersetzungen mit, z. B. Luther 1912 und Elberfelder 1905. Den Vers siehst du sofort.",
        voice: "Der Text erscheint sofort, und BibleZ teilt ihn für dich in kurze Abschnitte. Rechts wählst du die Übersetzung – zum Beispiel die Elberfelder 1905. BibleZ bringt mehrere freie Übersetzungen mit." },
      { title: "Hinzufügen", text: "Ein Tipp auf „Hinzufügen“ – dann liest du den Vers in Ruhe und übst ihn wie gewohnt.",
        voice: "Tippe auf „Hinzufügen“. Danach liest du den Vers in Ruhe und übst ihn so, wie du es aus dem ersten Video kennst." },
      { title: "Meine Verse", text: "Unter „Verse“ findest du alle Sammlungen – zum Lernen oder einfach zum Aufsagen.",
        voice: "Unter „Verse“ findest du alle deine Sammlungen. Mit „Lernen“ übst du, was fällig ist. Mit „Rezitieren“ sagst du einen Vers einfach so auf – das zählt nicht für deinen Lernplan." },
      { title: "Text einfügen", text: "Für andere Übersetzungen, Lieder oder eigene Texte. Steht im Titel eine Bibelstelle, führt ein Link zu Bibleserver.",
        voice: "Du möchtest eine andere Übersetzung lernen? Tippe auf das Plus und dann auf „Text einfügen“. Gib als Titel die Bibelstelle ein – dann führt dich ein Link zu Bibleserver. Dort kopierst du den Text und fügst ihn hier ein. Eigene Texte bleiben privat auf deinem Gerät." },
    ],
    outro: { kicker: "Als Nächstes", title: "Ganze Bibeltexte lernen", text: "Längere Abschnitte einprägen und verketten.",
      voice: "Im nächsten Video geht es um längere Bibeltexte – und wie du sie Stück für Stück einprägst." },
  },
  en: {
    ref: "Rom 8:28", ownTitle: "Romans 12:2", translation: "web",
    intro: { kicker: "BibleZ · Getting started", title: "Adding single verses", text: "Enter a reference, choose a translation, start.",
      voice: "In this video we show you how to add a Bible verse to BibleZ." },
    steps: [
      { title: "Add a verse", text: "On the start page or under “Verses”, tap “Add verse”.",
        voice: "On the start page, tap “Add verse”. You’ll also find this button under “Verses”." },
      { title: "Enter a reference", text: "Pick a suggestion or type the reference – abbreviations like “Rom 8:28” work.",
        voice: "Below you see suggestions for well-known verses. But you can also type any reference yourself, for example Romans 8:28. BibleZ understands abbreviations." },
      { title: "Choose a translation", text: "BibleZ comes with free translations such as the BSB, KJV and WEB. You see the verse right away.",
        voice: "The text appears right away, and BibleZ splits it into short chunks for you. On the right you choose the translation – for example the World English Bible. BibleZ comes with several free translations." },
      { title: "Add it", text: "Tap “Add” – then you read the verse calmly and practise it as usual.",
        voice: "Tap “Add”. Then you read the verse calmly and practise it the way you know from the first video." },
      { title: "My verses", text: "Under “Verses” you find all collections – to learn, or simply to recite.",
        voice: "Under “Verses” you find all your collections. “Learn” practises what’s due. “Recite” lets you simply say a verse – that doesn’t count for your learning plan." },
      { title: "Paste text", text: "For other translations, songs or your own texts. If the title is a Bible reference, a link takes you to Bibleserver.",
        voice: "Want to learn another translation? Tap the plus, then “Paste text”. Enter the reference as the title – then a link takes you to Bibleserver. Copy the text there and paste it here. Your own texts stay private on your device." },
    ],
    outro: { kicker: "Up next", title: "Learning whole passages", text: "Memorize and chain longer passages.",
      voice: "In the next video we look at longer Bible passages – and how to memorize them piece by piece." },
  },
};

export default async function verses(s) {
  const c = copy[s.lang];
  const { app, t } = s;
  const step = async (i) => s.caption({ step: `${s.lang === "de" ? "Schritt" : "Step"} ${i + 1}`, ...c.steps[i], index: i });
  const visible = (loc) => loc.locator("visible=true").first();

  // start with an onboarded, empty app
  await s.loadApp();
  await app.getByRole("button", { name: t("skip") }).click();
  await visible(app.getByRole("link", { name: t("addVerse") }).or(app.getByRole("button", { name: t("addVerse") }))).waitFor();
  await s.steps(c.steps.length);
  await s.page.evaluate((cc) => window.stage.card(cc), c.intro);
  await s.startRecording();
  await s.card(c.intro, 3000);
  await s.hideCard();

  await step(0);
  await s.voiced(-1500);
  await s.tap(visible(app.getByRole("link", { name: t("addVerse") }).or(app.getByRole("button", { name: t("addVerse") }))));

  await step(1);
  await s.voiced(-3500);
  await s.type(app.getByLabel(t("reference")), c.ref);
  await s.voiced();

  await step(2);
  await s.wait(3500);
  await s.select(app.getByLabel(t("translation")), c.translation);
  await s.voiced();

  await step(3);
  await s.voiced(-2500);
  await s.tap(app.getByRole("button", { name: t("create"), exact: true }));
  await s.wait(2000);
  await s.tap(app.getByRole("button", { name: t("ready") }));
  await s.wait(1500);
  await s.tap(app.getByRole("button", { name: t("reveal") }));
  await s.wait(1200);
  await s.tap(app.getByRole("button", { name: t("good"), exact: true }), { after: 1200 });
  await s.voiced();
  await s.tap(app.getByRole("button", { name: t("close") }));

  await step(4);
  await s.tap(visible(app.getByRole("link", { name: t("verses"), exact: true })));
  await s.hidePointer();
  await s.voiced(500);

  await step(5);
  await s.tap(app.locator("a.icon-btn[href=\"#/add\"]"));
  await s.tap(app.getByRole("button", { name: t("ownText"), exact: true }));
  await s.type(app.getByLabel(t("title"), { exact: true }), c.ownTitle);
  await s.voiced(-1000);
  await s.tap(app.getByRole("button", { name: t("cancel") }));
  await s.hidePointer();
  await s.wait(800);

  await s.card(c.outro, 3000);
}
