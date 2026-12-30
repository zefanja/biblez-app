/** Version from the root package.json, set by vite.config.ts. */
declare const __APP_VERSION__: string;
/** iOS test builds only: developer switch for the trial (BIBLEZ_DEVELOPER_SWITCH=on at build time). */
declare const __DEVELOPER_SWITCH__: boolean;
/** Operator named in the privacy policy, from BIBLEZ_* at build time (vite.config.ts); "" = unknown. */
declare const __OPERATOR__: { name: string; street: string; city: string; country: string; email: string; hostingProvider: string };
