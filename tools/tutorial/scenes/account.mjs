// Account and sync: the optional account, set it up with the one-time code, a second device,
// changes travel between the devices. Runs against a local account server that stands in for
// the default server (requests to it are routed there), with a made-up user.
export const title = { de: "Konto und Sync", en: "Account and sync" };
export const needsServer = true;

const copy = {
  de: {
    labels: ["Gerät 1", "Gerät 2"],
    user: { username: "anna", displayName: "Anna", password: "lernen-mit-biblez" },
    intro: { kicker: "BibleZ · Erste Schritte", title: "Konto und Sync", text: "Deine Verse auf Handy, Tablet und im Browser.",
      voice: "Du lernst auf mehreren Geräten? Mit einem Konto gleicht BibleZ deine Verse und deinen Lernstand zwischen ihnen ab." },
    steps: [
      { title: "Ein Konto ist optional", text: "BibleZ funktioniert ohne Anmeldung. Ein Konto brauchst du nur, um zwischen Geräten abzugleichen.",
        voice: "Zuerst: Ein Konto ist freiwillig. BibleZ funktioniert auch ohne, und deine Daten bleiben dann nur auf deinem Gerät. Die Anmeldung findest du in den Einstellungen." },
      { title: "Konto einrichten", text: "Von den Administratoren bekommst du Benutzernamen und Einrichtungscode. Dein Passwort wählst du selbst.",
        voice: "Konten vergeben die Administratoren des Servers. Du bekommst einen Benutzernamen und einen einmaligen Einrichtungscode. Tippe auf „Ich habe einen Einrichtungscode“, gib beides ein und wähle dein eigenes Passwort." },
      { title: "Angemeldet", text: "Deine Verse und dein Lernstand werden jetzt mit dem Server abgeglichen.",
        voice: "Fertig – du bist angemeldet. Deine Verse und dein Lernstand werden ab jetzt mit dem Server abgeglichen." },
      { title: "Zweites Gerät", text: "Auf dem zweiten Gerät meldest du dich mit Benutzername und Passwort an – deine Verse kommen mit.",
        voice: "Auf deinem zweiten Gerät meldest du dich einfach mit Benutzernamen und Passwort an. Nach einem Moment sind alle deine Verse auch hier." },
      { title: "Immer auf dem gleichen Stand", text: "Änderungen werden automatisch abgeglichen. Sofort geht es mit „Jetzt abgleichen“.",
        voice: "Fügst du auf einem Gerät einen Vers hinzu oder übst, wird das automatisch abgeglichen. Wenn du nicht warten willst, tippe auf „Jetzt abgleichen“." },
    ],
    outro: { kicker: "BibleZ", title: "Viel Freude beim Lernen!", text: "Gottes Wort im Herzen tragen.",
      voice: "Das war’s! Viel Freude beim Auswendiglernen mit BibleZ." },
  },
  en: {
    labels: ["Device 1", "Device 2"],
    user: { username: "anna", displayName: "Anna", password: "learning-with-biblez" },
    intro: { kicker: "BibleZ · Getting started", title: "Account and sync", text: "Your verses on phone, tablet and in the browser.",
      voice: "Do you learn on more than one device? With an account, BibleZ keeps your verses and your progress in sync between them." },
    steps: [
      { title: "An account is optional", text: "BibleZ works without signing in. You only need an account to sync between devices.",
        voice: "First of all: an account is optional. BibleZ works without one, and your data then stays on your device only. You’ll find the sign-in in the settings." },
      { title: "Set up your account", text: "The admins give you a user name and a setup code. You choose your password yourself.",
        voice: "Accounts are handed out by the server's admins. You get a user name and a one-time setup code. Tap “I have a setup code”, enter both and choose your own password." },
      { title: "Signed in", text: "Your verses and your progress are now synced with the server.",
        voice: "Done – you’re signed in. From now on your verses and your progress are synced with the server." },
      { title: "A second device", text: "On the second device you sign in with user name and password – your verses come along.",
        voice: "On your second device you simply sign in with your user name and password. After a moment all your verses are there too." },
      { title: "Always up to date", text: "Changes are synced automatically. “Sync now” does it right away.",
        voice: "When you add a verse or practise on one device, it is synced automatically. If you don’t want to wait, tap “Sync now”." },
    ],
    outro: { kicker: "BibleZ", title: "Enjoy learning!", text: "Carry God’s Word in your heart.",
      voice: "That’s it! Enjoy memorizing Scripture with BibleZ." },
  },
};

export default async function account(s) {
  const c = copy[s.lang];
  const { app, app2, t } = s;
  const step = async (i) => s.caption({ step: `${s.lang === "de" ? "Schritt" : "Step"} ${i + 1}`, ...c.steps[i], index: i });
  const visible = (loc) => loc.locator("visible=true").first();
  const nav = (a, key) => visible(a.getByRole("link", { name: t(key), exact: true }));
  const card = (a) => a.locator(".account-card");
  const user = await s.account.createUser(c.user.username, c.user.displayName);

  // device 1 already has two verses; device 2 is new
  await s.layout(true, ...c.labels);
  const f1 = await s.loadApp("", 1);
  await app.getByRole("button", { name: t("skip") }).click();
  for (const chip of [s.lang === "de" ? "Röm 8,28" : "Romans 8:28", s.lang === "de" ? "Jes 41,10" : "Isaiah 41:10"]) {
    await f1.evaluate(() => { location.hash = "#/add"; });
    await app.getByRole("button", { name: chip, exact: true }).click();
    await app.getByRole("button", { name: t("create"), exact: true }).click();
    await app.getByRole("button", { name: t("ready") }).waitFor();
    await app.getByRole("button", { name: t("back") }).click();
  }
  await nav(app, "verses").click();
  await s.loadApp("", 2);
  await app2.getByRole("button", { name: t("skip") }).click();
  await nav(app2, "settings").click();
  await s.steps(c.steps.length);
  await s.page.evaluate((cc) => window.stage.card(cc), c.intro);
  await s.startRecording();
  await s.card(c.intro, 3000);
  await s.hideCard();

  await step(0);
  await s.wait(2500);
  await s.tap(nav(app, "settings"));
  await s.hidePointer();
  await s.reveal(card(app), 1400);
  await s.voiced();

  await step(1);
  await s.tap(card(app).getByRole("link", { name: t("accSignIn") }));
  await s.tap(app.getByRole("button", { name: t("accHaveCode") }), { after: 1500 });
  await s.type(app.getByLabel(t("accUsername")), c.user.username);
  await s.type(app.getByLabel(t("accSetupCode")), user.setupCode, 60);
  await s.voiced(-2500);
  await s.type(app.getByLabel(t("accNewPassword")), c.user.password, 45);
  await s.type(app.getByLabel(t("accRepeatPassword")), c.user.password, 45);
  await s.tap(app.getByRole("button", { name: t("accSetupSubmit") }));
  await card(app).getByTestId("sync-status").getByText(new RegExp(`^${t("syncLast", { time: "" }).trim()}`)).waitFor();
  await s.hidePointer();
  await s.reveal(card(app));

  await step(2);
  await s.voiced(500);

  await step(3);
  await s.reveal(card(app2), 1200);
  await s.tap(card(app2).getByRole("link", { name: t("accSignIn") }));
  await s.type(app2.getByLabel(t("accUsername")), c.user.username);
  await s.type(app2.getByLabel(t("accPassword"), { exact: true }), c.user.password, 45);
  await s.tap(app2.locator("form").getByRole("button", { name: t("accSignIn"), exact: true }));
  await card(app2).getByTestId("sync-status").getByText(new RegExp(`^${t("syncLast", { time: "" }).trim()}`)).waitFor();
  await s.reveal(card(app2));
  await s.wait(1200);
  await s.tap(nav(app2, "verses"));
  await s.hidePointer();
  await s.voiced(500);

  await step(4);
  await s.tap(app2.locator("a.icon-btn[href=\"#/add\"]"));
  await s.tap(app2.getByRole("button", { name: s.lang === "de" ? "Ps 23" : "Psalm 23", exact: true }), { after: 1500 });
  await s.tap(app2.getByRole("button", { name: t("create"), exact: true }), { after: 1200 });
  await s.tap(app2.getByRole("button", { name: t("back") }));
  await s.wait(4500); // device 2 pushes its change after a few seconds
  await s.tap(nav(app, "settings"));
  await s.reveal(card(app));
  await s.tap(card(app).getByRole("button", { name: t("syncNow") }), { after: 1500 });
  await s.tap(nav(app, "verses"));
  await s.hidePointer();
  await s.voiced(1000);

  await s.card(c.outro, 3000);
}
