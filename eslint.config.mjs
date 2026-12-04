import js from "@eslint/js";
import tseslint from "typescript-eslint";

const effectHooks = ["useEffect", "useLayoutEffect"];
const measuredLayoutHook = "packages/ui/src/hooks/use-measured.ts";

const restrictHooks = (names) => ({
  "no-restricted-imports": [
    "error",
    {
      paths: ["react", "preact/hooks"].map((name) => ({
        name,
        importNames: names,
        message: "Effects are not allowed; see docs/engineering-guidelines.md.",
      })),
    },
  ],
  "no-restricted-syntax": [
    "error",
    ...names.map((hook) => ({
      selector: `Identifier[name='${hook}']`,
      message: `${hook} is not allowed; see docs/engineering-guidelines.md.`,
    })),
  ],
});

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/.turbo/**",
      "**/coverage/**",
      "playwright-report/**",
      "test-results/**",
      "**/*.gen.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: "module",
      globals: { process: "readonly", URL: "readonly", fetch: "readonly" },
    },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "max-params": ["error", 3],
      "no-console": "error",
      "no-nested-ternary": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      ...restrictHooks(effectHooks),
    },
  },
  {
    files: [measuredLayoutHook],
    rules: restrictHooks(["useEffect"]),
  },
);
