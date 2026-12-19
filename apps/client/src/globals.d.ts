/** Version from the root package.json, set by vite.config.ts. */
declare const __APP_VERSION__: string;
/** Operator named in the privacy policy, from BIBLEZ_* at build time (vite.config.ts); "" = unknown. */
declare const __OPERATOR__: { name: string; street: string; city: string; country: string; email: string; hostingProvider: string };
