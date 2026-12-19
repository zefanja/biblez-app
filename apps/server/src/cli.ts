// Command line for the server's database, e.g. when nobody can sign in any more.
//   node dist/cli.js create-admin <username> [display name]
//   node dist/cli.js reset <username>
//   node dist/cli.js list
// With several churches (BIBLEZ_TENANTS_DIR, BIBLEZ_TENANT_URL; see tenants.ts):
//   node dist/cli.js tenants
//   node dist/cli.js create-tenant <short-name> <church name> [--admin <username>] [--email <address>]
//   node dist/cli.js --tenant <short-name> list|reset|create-admin …
import { createUser, resetAccess, type Access } from "./accounts";
import { config } from "./config";
import { openDb, type Db } from "./db";
import { createMailer, mails } from "./mail";
import { TenantError, Tenants } from "./tenants";

/** "--name value" options out of the arguments. */
function options(args: string[]): { rest: string[]; opt: Record<string, string> } {
  const rest: string[] = [];
  const opt: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const m = /^--(\w+)$/.exec(args[i]!);
    if (m) opt[m[1]!] = args[++i] ?? "";
    else rest.push(args[i]!);
  }
  return { rest, opt };
}

const { rest: args, opt } = options(process.argv.slice(2));
const [cmd, username, ...rest] = args;
const until = (t: number) => new Date(t).toISOString().slice(0, 10);
const tenants = config.tenantsDir && config.tenantUrl ? new Tenants({ dir: config.tenantsDir, urlTemplate: config.tenantUrl, app: {} }) : null;
const needTenants = () => {
  if (!tenants) throw new TenantError("Mehrere Gemeinden sind nicht eingerichtet: BIBLEZ_TENANTS_DIR und BIBLEZ_TENANT_URL fehlen.");
  return tenants;
};

/** The setup link for a new code (filled in user name and code). */
const setupLink = (base: string, a: Access) => `${base}/admin/#/setup?user=${encodeURIComponent(a.user.username)}&code=${a.setupCode}`;

async function invite(base: string, a: Access) {
  const mailer = createMailer(config.smtpUrl, config.mailFrom || "BibleZ <biblez@localhost>");
  if (!mailer) throw new TenantError("Keine E-Mail verschickt: BIBLEZ_SMTP_URL fehlt. Gib den Link oben selbst weiter.");
  const m = mails.invite("de", {
    name: a.user.displayName,
    inviter: "BibleZ",
    username: a.user.username,
    code: a.setupCode,
    url: setupLink(base, a),
    server: base,
    until: new Date(a.setupExpiresAt).toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" }),
  });
  await mailer.send({ to: a.invitedTo!, ...m });
  console.log(`Einladung an ${a.invitedTo} verschickt.`);
}

function userCommands(db: Db, base: string): boolean {
  if (cmd === "create-admin" && username) {
    const r = createUser(db, null, { username, displayName: rest.join(" ") || username, role: "admin" });
    console.log(`Admin "${r.user.username}" angelegt. Einrichtungscode: ${r.setupCode} (bis ${until(r.setupExpiresAt)})`);
    if (base) console.log(`Link: ${setupLink(base, r)}`);
  } else if (cmd === "reset" && username) {
    const row = db.prepare("SELECT id FROM user WHERE username = ?").get(username.toLowerCase()) as { id: string } | undefined;
    if (!row) throw new Error(`Kein Konto "${username}"`);
    const r = resetAccess(db, null, row.id);
    console.log(`Zugang von "${r.user.username}" zurückgesetzt. Einrichtungscode: ${r.setupCode} (bis ${until(r.setupExpiresAt)})`);
    if (base) console.log(`Link: ${setupLink(base, r)}`);
  } else if (cmd === "list") {
    for (const u of db.prepare("SELECT username, display_name, role, disabled_at, password_hash IS NOT NULL AS active, signup FROM user ORDER BY username").all() as {
      username: string;
      display_name: string;
      role: string;
      disabled_at: number | null;
      active: number;
      signup: string | null;
    }[])
      console.log(`${u.username.padEnd(24)} ${u.role.padEnd(10)} ${u.disabled_at ? "deaktiviert" : u.signup === "pending" ? "unbestätigt" : u.active ? "aktiv" : "wartet"}  ${u.display_name}`);
  } else return false;
  return true;
}

async function main() {
  if (cmd === "tenants") {
    const list = needTenants().list();
    if (!list.length) console.log("Noch keine Gemeinden. Anlegen: create-tenant <kurzname> <name>");
    for (const t of list) console.log(`${t.slug.padEnd(24)} ${String(t.people).padStart(4)} Personen  ${t.url}  ${t.name}`);
    return;
  }
  if (cmd === "create-tenant" && username) {
    const name = rest.join(" ").trim();
    if (!name) throw new TenantError("Bitte den Namen der Gemeinde angeben: create-tenant <kurzname> <name>");
    const { url, access } = needTenants().create(username, name, { username: opt.admin, email: opt.email });
    console.log(
      [
        `Gemeinde "${name}" angelegt: ${url}`,
        `  Dashboard:          ${url}/admin/`,
        `  Erster Admin:       ${access.user.username}`,
        `  Einrichtungscode:   ${access.setupCode} (bis ${until(access.setupExpiresAt)})`,
        `  Link zum Einrichten: ${setupLink(url, access)}`,
      ].join("\n"),
    );
    if (access.invitedTo) await invite(url, access);
    return;
  }
  if (opt.tenant) {
    const t = needTenants();
    const db = t.openDb(opt.tenant);
    try {
      if (userCommands(db, t.url(opt.tenant))) return;
    } finally {
      db.close();
    }
  } else {
    const db = openDb(config.db);
    try {
      if (userCommands(db, config.publicUrl)) return;
    } finally {
      db.close();
    }
  }
  console.log(
    [
      "Befehle: create-admin <benutzername> [anzeigename] · reset <benutzername> · list",
      "Mehrere Gemeinden: tenants · create-tenant <kurzname> <name> [--admin <benutzername>] [--email <adresse>]",
      "  und die Befehle oben für eine Gemeinde mit --tenant <kurzname>",
    ].join("\n"),
  );
  process.exitCode = 1;
}

main()
  .catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => tenants?.close());
