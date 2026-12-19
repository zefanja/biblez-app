// Onboarding: welcome screen → read the first verse → first practice session → start page.
const copy = {
  de: {
    intro: { kicker: "BibleZ · Erste Schritte", title: "Dein erster Vers", text: "In zwei Minuten vom Start der App bis zur ersten Übung." },
    steps: [
      { title: "Willkommen", text: "Beim ersten Start schlägt BibleZ dir einen Vers vor. Ein Konto brauchst du nicht – alles bleibt auf deinem Gerät." },
      { title: "Vers lesen", text: "Lies den Vers zwei- oder dreimal in Ruhe, am besten laut. BibleZ hat ihn schon in kurze Abschnitte geteilt." },
      { title: "Aufsagen", text: "Jetzt übst du Abschnitt für Abschnitt. Auf Stufe 1 siehst du die Wortanfänge als Hilfe. Sag den Abschnitt auf – laut oder in Gedanken." },
      { title: "Aufdecken und bewerten", text: "Deck auf und vergleiche. Wusstest du es, tippe auf „Gut“. Wenn nicht, auf „Nochmal“ – der Abschnitt kommt gleich wieder." },
      { title: "Geschafft!", text: "Für heute ist der Vers dran gewesen. BibleZ plant die nächsten Wiederholungen – die Abstände werden immer größer." },
      { title: "Deine Startseite", text: "Hier siehst du jeden Tag, was ansteht. Morgen geht es mit der nächsten Stufe weiter." },
    ],
    outro: { kicker: "Als Nächstes", title: "Eigene Verse hinzufügen", text: "Im nächsten Video: einzelne Verse und ganze Bibeltexte lernen." },
  },
  en: {
    intro: { kicker: "BibleZ · Getting started", title: "Your first verse", text: "From opening the app to your first practice in two minutes." },
    steps: [
      { title: "Welcome", text: "On first launch BibleZ suggests a verse. You don’t need an account – everything stays on your device." },
      { title: "Read the verse", text: "Read the verse calmly two or three times, ideally out loud. BibleZ has already split it into short chunks." },
      { title: "Say it", text: "Now you practise chunk by chunk. On stage 1 you see the start of each word as a hint. Say the chunk – out loud or in your head." },
      { title: "Reveal and rate", text: "Reveal and compare. If you knew it, tap “Good”. If not, tap “Again” – the chunk comes back shortly." },
      { title: "Well done!", text: "That’s it for this verse today. BibleZ schedules the next reviews – the gaps keep getting longer." },
      { title: "Your start page", text: "Every day you see here what’s due. Tomorrow you continue with the next stage." },
    ],
    outro: { kicker: "Up next", title: "Add your own verses", text: "In the next video: learning single verses and whole Bible passages." },
  },
};

export default async function onboarding(s) {
  const c = copy[s.lang];
  const { app, t } = s;
  const step = async (i) => s.caption({ step: `${s.lang === "de" ? "Schritt" : "Step"} ${i + 1}`, ...c.steps[i], index: i });

  await s.loadApp();
  await s.steps(c.steps.length);
  await s.page.evaluate((cc) => window.stage.card(cc), c.intro); // shown before recording starts
  await s.startRecording();
  await s.card(c.intro, 3500);
  await s.hideCard();

  await step(0);
  await s.wait(5500);
  await s.tap(app.getByRole("button", { name: t("startWith", { title: s.lang === "de" ? "Johannes 3,16" : "John 3:16" }) }));

  await step(1);
  await s.wait(6500);
  await s.tap(app.getByRole("button", { name: t("ready") }));

  await step(2);
  await s.wait(6500);
  await s.tap(app.getByRole("button", { name: t("reveal") }));
  await step(3);
  await s.wait(5500);
  // first chunk: "Again" once, so viewers see it come back
  await s.tap(app.getByRole("button", { name: t("again"), exact: true }));
  for (let i = 0; i < 20; i++) {
    const reveal = app.getByRole("button", { name: t("reveal") });
    if (!(await reveal.isVisible().catch(() => false))) break;
    const fast = i > 2;
    await s.tap(reveal, { pause: fast ? 350 : 600, after: fast ? 700 : 1600 });
    await s.tap(app.getByRole("button", { name: t("good"), exact: true }), { pause: fast ? 350 : 600, after: fast ? 500 : 900 });
  }
  await app.getByText(t("doneTitle")).waitFor();
  await s.hidePointer();
  await step(4);
  await s.wait(6000);
  await s.tap(app.getByRole("button", { name: t("toHome") }));
  await s.hidePointer();
  await step(5);
  await s.wait(6500);

  await s.card(c.outro, 4500);
}
