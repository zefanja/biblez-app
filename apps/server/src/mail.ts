// E-mails of the account server: confirmation of a sign-up, password reset.
// Sent over SMTP (BIBLEZ_SMTP_URL, see docs/DEPLOY.md); "log" prints them instead (development).
import { createTransport } from "nodemailer";

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/** null when no SMTP server is set: then there is no sign-up and no reset by e-mail. */
export function createMailer(url: string, from: string): Mailer | null {
  if (!url) return null;
  if (url === "log")
    return {
      send(m) {
        console.log(`\n──── mail to ${m.to}: ${m.subject}\n${m.text}\n────\n`);
        return Promise.resolve();
      },
    };
  const transport = createTransport(url);
  return {
    async send(m) {
      await transport.sendMail({ from, to: m.to, subject: m.subject, text: m.text });
    },
  };
}

export type Lang = "de" | "en";
export const mailLang = (v: unknown): Lang => (v === "en" ? "en" : "de");

const hoursText = (lang: Lang, h: number) => (lang === "de" ? `${h} Stunden` : `${h} hours`);

/** Plain-text mails, German and English. */
export const mails = {
  confirm(lang: Lang, p: { name: string; username: string; url: string; hours: number }): Omit<Mail, "to"> {
    return lang === "de"
      ? {
          subject: "BibleZ: Bitte bestätige deine E-Mail-Adresse",
          text: `Hallo ${p.name},

du hast dich bei BibleZ mit dem Benutzernamen „${p.username}“ registriert.
Bitte bestätige deine E-Mail-Adresse mit diesem Link:

${p.url}

Der Link gilt ${hoursText(lang, p.hours)}. Danach wird die Registrierung gelöscht.

Warst du das nicht? Dann ignoriere diese E-Mail einfach.`,
        }
      : {
          subject: "BibleZ: Please confirm your e-mail address",
          text: `Hello ${p.name},

you signed up for BibleZ with the user name "${p.username}".
Please confirm your e-mail address with this link:

${p.url}

The link is valid for ${hoursText(lang, p.hours)}. After that the sign-up is deleted.

Wasn't you? Then just ignore this e-mail.`,
        };
  },

  /** Someone tried to sign up with an address that already has an account. */
  exists(lang: Lang, p: { usernames: string[]; forgotUrl: string }): Omit<Mail, "to"> {
    const names = p.usernames.join(", ");
    return lang === "de"
      ? {
          subject: "BibleZ: Du hast schon ein Konto",
          text: `Hallo,

gerade hat sich jemand mit dieser E-Mail-Adresse bei BibleZ registrieren wollen.
Zu dieser Adresse gibt es schon ein Konto (Benutzername: ${names}).

Passwort vergessen? Hier kannst du ein neues wählen:
${p.forgotUrl}

Warst du das nicht? Dann ignoriere diese E-Mail einfach. Es wurde nichts geändert.`,
        }
      : {
          subject: "BibleZ: You already have an account",
          text: `Hello,

someone just tried to sign up for BibleZ with this e-mail address.
There already is an account for this address (user name: ${names}).

Forgot your password? Choose a new one here:
${p.forgotUrl}

Wasn't you? Then just ignore this e-mail. Nothing was changed.`,
        };
  },

  reset(lang: Lang, p: { name: string; username: string; url: string; hours: number }): Omit<Mail, "to"> {
    return lang === "de"
      ? {
          subject: "BibleZ: Neues Passwort wählen",
          text: `Hallo ${p.name},

für dein BibleZ-Konto „${p.username}“ wurde ein neues Passwort angefordert.
Mit diesem Link wählst du es:

${p.url}

Der Link gilt ${hoursText(lang, p.hours)} und nur einmal. Danach bist du auf allen Geräten abgemeldet
und meldest dich mit dem neuen Passwort wieder an.

Warst du das nicht? Dann ignoriere diese E-Mail einfach. Dein Passwort bleibt, wie es ist.`,
        }
      : {
          subject: "BibleZ: Choose a new password",
          text: `Hello ${p.name},

a new password was requested for your BibleZ account "${p.username}".
Choose it with this link:

${p.url}

The link is valid for ${hoursText(lang, p.hours)} and only once. Afterwards you are signed out on
every device and sign in again with the new password.

Wasn't you? Then just ignore this e-mail. Your password stays as it is.`,
        };
  },
};
