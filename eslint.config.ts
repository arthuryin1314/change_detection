import js from '@eslint/js';
import globals from "globals";
import pluginVue from "eslint-plugin-vue";
import tseslint from "typescript-eslint";
import { defineConfig } from "eslint/config";

export default defineConfig([
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "src/assets/icons/**",
      "auto-imports.d.ts",
      "components.d.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs["flat/recommended"],
  {
    files: ["**/*.{js,mjs,cjs,ts,mts,cts,vue}"],
    languageOptions: {
      globals: globals.browser,
      parserOptions: {
        parser: tseslint.parser,
      },
    },
    rules: {
      "no-multi-spaces": "error",
      "space-infix-ops": "error",
      "indent": ["error", 2],
      "vue/script-indent": ["error", 2],
      "vue/multi-word-component-names": "off",
    },
  },
]);
