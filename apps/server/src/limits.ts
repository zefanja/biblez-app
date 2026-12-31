// Rate limits and size limits of the account server (docs/DEPLOY.md, "Schutz vor Missbrauch").

/** Largest request body we accept, after unpacking (a first upload of a big collection). */
export const MAX_BODY = 32 * 1024 * 1024;
/** Largest request body as sent (gzipped or not); docker/nginx.conf allows the same. */
export const MAX_RAW_BODY = 8 * 1024 * 1024;
/** Sign-in, sign-up etc.: anyone may send these, and they are tiny. */
export const MAX_AUTH_BODY = 64 * 1024;
/** Synced learning data per account, unless BIBLEZ_STORAGE_MB says otherwise. */
export const STORAGE_MB = 25;
/** Sign-up mails per hour for the whole server, all churches together. */
export const SIGNUP_MAILS_PER_HOUR = 100;

const HOUR = 60 * 60 * 1000;

/** Counts events per key in a sliding window (default: 10 in 15 minutes). */
export class Throttle {
  private hits = new Map<string, number[]>();
  constructor(
    private max = 10,
    private windowMs = 15 * 60 * 1000,
  ) {}
  private recent(key: string, now: number) {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }
  blocked(key: string) {
    return this.recent(key, Date.now()).length >= this.max;
  }
  fail(key: string) {
    const now = Date.now();
    this.hits.set(key, [...this.recent(key, now), now]);
    if (this.hits.size > 10_000) this.hits.delete(this.hits.keys().next().value!);
  }
  clear(key: string) {
    this.hits.delete(key);
  }
}

/** One for the whole process: the churches share the mail account and its reputation. */
export const signupTotalThrottle = (max = SIGNUP_MAILS_PER_HOUR) => new Throttle(max, HOUR);

/**
 * The key an address counts under. One IPv6 connection owns a whole /64 (2^64 addresses), so
 * those count together; IPv4 written as IPv6 (::ffff:1.2.3.4) counts as IPv4.
 */
export function ipKey(ip: string): string {
  const s = ip.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4) return v4[1]!;
  if (!s.includes(":")) return s;
  const [head = "", tail] = s.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
