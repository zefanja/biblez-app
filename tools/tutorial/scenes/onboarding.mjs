// Onboarding: welcome screen → read the first verse → first practice session → start page.
export const title = { de: "Dein erster Vers", en: "Your first verse" };

const copy = {
  de: {
    intro: { kicker: "BibleZ · Erste Schritte", title: "Dein erster Vers", text: "Vom ersten Start bis zur ersten Übung.",
      voice: "Willkommen bei BibleZ! In diesem Video lernst du deinen ersten Bibelvers – vom ersten Start der App bis zur ersten Übung." },
    steps: [
      { title: "Willkommen", text: "Beim ersten Start schlägt BibleZ dir einen Vers vor. Ein Konto brauchst du nicht – alles bleibt auf deinem Gerät.",
        voice: "Beim ersten Start schlägt dir BibleZ einen Vers vor: Johannes 3,16. Du brauchst dafür kein Konto – deine Daten bleiben auf deinem Gerät. Wir tippen auf „Mit Johannes 3,16 beginnen“." },
      { title: "Vers lesen", text: "Lies den Vers zwei- oder dreimal in Ruhe, am besten laut. BibleZ hat ihn schon in kurze Abschnitte geteilt.",
        voice: "Lies den Vers zuerst in Ruhe durch, am besten zwei- oder dreimal laut. BibleZ hat ihn schon in kurze Abschnitte geteilt. Wenn du bereit bist, tippe auf „Ich bin bereit“." },
      { title: "Aufsagen", text: "Jetzt übst du Abschnitt für Abschnitt. Auf Stufe 1 hat der Text Lücken: Von einigen Wörtern siehst du nur den Anfangsbuchstaben. Sag den Abschnitt auf – laut oder in Gedanken.",
        voice: "Jetzt übst du Abschnitt für Abschnitt. Auf Stufe 1 siehst du von einigen Wörtern nur den Anfangsbuchstaben. Sag den Abschnitt auf – laut oder in Gedanken – und tippe dann auf „Aufdecken“." },
      { title: "Aufdecken und bewerten", text: "Deck auf und vergleiche. Wusstest du es, tippe auf „Gut“. Wenn nicht, auf „Nochmal“ – der Abschnitt kommt gleich wieder.",
        voice: "Vergleiche mit dem Text. Wusstest du es, tippe auf „Gut“. Wenn nicht, tippe auf „Nochmal“ – dann kommt der Abschnitt gleich noch einmal. So geht es weiter, bis alle Abschnitte sitzen." },
      { title: "Geschafft!", text: "Das war die erste Runde. BibleZ plant die nächsten Wiederholungen – die Abstände werden immer größer.",
        voice: "Geschafft! Das war deine erste Runde. BibleZ plant jetzt die nächsten Wiederholungen für dich, und die Abstände werden mit der Zeit immer größer." },
      { title: "Deine Startseite", text: "Hier siehst du jeden Tag, was ansteht. Morgen geht es mit der nächsten Stufe weiter.",
        voice: "Auf der Startseite siehst du jeden Tag, was ansteht. Komm morgen wieder – dann geht es mit der nächsten Stufe weiter." },
    ],
    outro: { kicker: "Als Nächstes", title: "Eigene Verse hinzufügen", text: "Im nächsten Video: einzelne Verse und ganze Bibeltexte lernen.",
      voice: "Im nächsten Video zeigen wir dir, wie du eigene Verse und ganze Bibeltexte hinzufügst." },
  },
  en: {
    intro: { kicker: "BibleZ · Getting started", title: "Your first verse", text: "From first launch to your first practice.",
      voice: "Welcome to BibleZ! In this video you’ll learn your first Bible verse – from opening the app for the first time to your first practice." },
    steps: [
      { title: "Welcome", text: "On first launch BibleZ suggests a verse. You don’t need an account – everything stays on your device.",
        voice: "On first launch BibleZ suggests a verse: John 3:16. You don’t need an account – your data stays on your device. Let’s tap “Start with John 3:16”." },
      { title: "Read the verse", text: "Read the verse calmly two or three times, ideally out loud. BibleZ has already split it into short chunks.",
        voice: "First, read the verse calmly, ideally two or three times out loud. BibleZ has already split it into short chunks. When you’re ready, tap “I’m ready”." },
      { title: "Say it", text: "Now you practise chunk by chunk. On stage 1 the text has gaps: some words show only their first letter. Say the chunk – out loud or in your head.",
        voice: "Now you practise chunk by chunk. On stage 1 some words show only their first letter. Say the chunk – out loud or in your head – and then tap “Reveal”." },
      { title: "Reveal and rate", text: "Reveal and compare. If you knew it, tap “Good”. If not, tap “Again” – the chunk comes back shortly.",
        voice: "Compare with the text. If you knew it, tap “Good”. If not, tap “Again” – and the chunk comes back shortly. You go on like this until every chunk sits." },
      { title: "Well done!", text: "That was the first round. BibleZ schedules the next reviews – the gaps keep getting longer.",
        voice: "Well done! That was your first round. BibleZ now schedules the next reviews for you, and the gaps get longer over time." },
      { title: "Your start page", text: "Every day you see here what’s due. Tomorrow you continue with the next stage.",
        voice: "Your start page shows what’s due each day. Come back tomorrow – then you continue with the next stage." },
    ],
    outro: { kicker: "Up next", title: "Add your own verses", text: "In the next video: learning single verses and whole Bible passages.",
      voice: "In the next video we’ll show you how to add your own verses and whole Bible passages." },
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
  await s.voiced(-1500);
  await s.tap(app.getByRole("button", { name: t("startWith", { title: s.lang === "de" ? "Johannes 3,16" : "John 3:16" }) }));

  await step(1);
  await s.voiced(-1200);
  await s.tap(app.getByRole("button", { name: t("ready") }));

  await step(2);
  await s.voiced(-1000);
  await s.tap(app.getByRole("button", { name: t("reveal") }));
  await step(3);
  await s.wait(4000);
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
  await s.voiced();
  await s.tap(app.getByRole("button", { name: t("toHome") }));
  await s.hidePointer();
  await step(5);
  await s.voiced(500);

  await s.card(c.outro, 3000);
}
