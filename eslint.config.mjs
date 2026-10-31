import eslint from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "tmp/wt-*/**",
      "**/dist/**",
      "**/coverage/**",
      "**/.vite/**",
      "**/.next/**",
      "**/.agents/**",
      "**/.qoder/**",
      "**/playwright-report/**",
      "**/test-results/**",
      "**/test-artifacts/**",
      "**/.runner-cache/**",
      "**/.venv/**",
      "**/venv/**",
      "docs/openapi.json",
      "packages/shared/src/api/generated.ts",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      "react-hooks": reactHooks,
    },
    rules: {
      "no-console": "off",
      "no-constant-condition": ["error", { checkLoops: false }],
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          caughtErrors: "none",
          varsIgnorePattern: "^_",
        },
      ],
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
  {
    files: [
      "buyers-frontend/**/*.{ts,tsx}",
      "admin-frontend/**/*.{ts,tsx}",
      "super-admin-frontend/**/*.{ts,tsx}",
      "packages/shared/**/*.{ts,tsx}",
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    files: [
      "auth-service/**/*.ts",
      "e2e/**/*.ts",
      "playwright.config.ts",
      "**/vite.config.ts",
      "**/vitest.config.ts",
    ],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ["**/*.{test,spec}.{ts,tsx,mjs}"],
    languageOptions: {
      globals: globals.vitest,
    },
  },
  {
    files: ["**/*.{mjs,cjs,js}"],
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      "no-console": "off",
      "@typescript-eslint/no-require-imports": "off",
    },
  },
);
