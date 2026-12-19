// Command line for the server's database, e.g. when nobody can sign in any more.
//   node dist/cli.js create-admin <username> [display name]
//   node dist/cli.js reset <username>
//   node dist/cli.js list
import { createUser, resetAccess } from "./accounts";
import { config } from "./config";
import { openDb } from "./db";

const [cmd, username, ...rest] = process.argv.slice(2);
const db = openDb(config.db);
const until = (t: number) => new Date(t).toISOString().slice(0, 10);

try {
  if (cmd === "create-admin" && username) {
    const r = createUser(db, null, { username, displayName: rest.join(" ") || username, role: "admin" });
    console.log(`Admin "${r.user.username}" angelegt. Einrichtungscode: ${r.setupCode} (bis ${until(r.setupExpiresAt)})`);
  } else if (cmd === "reset" && username) {
    const row = db.prepare("SELECT id FROM user WHERE username = ?").get(username.toLowerCase()) as { id: string } | undefined;
    if (!row) throw new Error(`Kein Konto "${username}"`);
    const r = resetAccess(db, null, row.id);
    console.log(`Zugang von "${r.user.username}" zurückgesetzt. Einrichtungscode: ${r.setupCode} (bis ${until(r.setupExpiresAt)})`);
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
  } else {
    console.log("Befehle: create-admin <benutzername> [anzeigename] · reset <benutzername> · list");
    process.exitCode = 1;
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  db.close();
}
