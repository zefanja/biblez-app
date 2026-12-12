// Type-aware lint for the whole monorepo. Deliberately small: only rules that find
// real bugs the typechecker misses. Run with `pnpm lint` (part of `pnpm check`).
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["**/node_modules/**", "**/dist/**", "**/.out/**", "apps/client/android/**", "apps/client/ios/**", "**/*.mjs", "**/*.js"],
  },
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { "@typescript-eslint": tseslint.plugin },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      // A promise nobody awaits loses its error and its ordering: with the async
      // SqlDriver that means silently lost or out-of-order writes. Fire-and-forget
      // on purpose is written as `void promise` (with its own .catch where it matters).
      "@typescript-eslint/no-floating-promises": ["error", { ignoreVoid: true }],
    },
  },
  {
    // React hooks in app and dashboard: hooks called conditionally break state,
    // missing effect dependencies show stale data.
    files: ["apps/client/src/**/*.tsx", "apps/admin/src/**/*.tsx", "apps/client/src/**/*.ts", "apps/admin/src/**/*.ts"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
);
