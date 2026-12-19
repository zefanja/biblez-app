// BIBLEZ_SMTP_URL is parsed with the WHATWG URL API (nodemailer's own parser uses the
// deprecated url.parse()). The options must match what nodemailer made of the same URL.
import { createRequire } from "node:module";
import { expect, it } from "vitest";
import { smtpOptions } from "../src/mail";

const shared = createRequire(import.meta.url)("nodemailer/lib/shared") as { parseConnectionUrl(url: string): unknown };

const urls = [
  "smtps://biblez%40example.org:secret@moondust.uberspace.de:465",
  "smtp://user:p%40ss%3Aword%25@mail.example.org:587",
  "smtp://user:pa:ss@mail.example.org",
  "smtps://mail.example.org",
  "smtp://u:p@mail.example.org:25?tls.rejectUnauthorized=false&pool=true&maxConnections=3&name=biblez",
];

it.each(urls)("reads %s like nodemailer", (url) => {
  expect(smtpOptions(url)).toEqual(shared.parseConnectionUrl(url));
});

it("decodes user and password", () => {
  expect(smtpOptions(urls[0]!)).toEqual({
    secure: true,
    host: "moondust.uberspace.de",
    port: 465,
    auth: { user: "biblez@example.org", pass: "secret" },
  });
});
