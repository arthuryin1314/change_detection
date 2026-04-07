import js from "@eslint/js";
import globals from "globals";
import pluginVue from "eslint-plugin-vue";
import { defineConfig } from "eslint/config";

export default defineConfig([
  // JS + Vue 文件检查
  {
    files: ["**/*.{js,mjs,cjs,vue}"],
    plugins: { js },
    extends: ["js/recommended", ...pluginVue.configs["flat/recommended"]],
    languageOptions: {
      globals: globals.browser,
    },
    // 👇 关键：开启空格、等号、缩进自动修复规则
    rules: {
      "no-multi-spaces": "error", // 禁止多余空格
      "space-infix-ops": "error", // 等号、运算符前后必须有且仅有1个空格
      "indent": ["error", 2], // 缩进2个空格
      "vue/script-indent": ["error", 2], // Vue script 缩进
    },
  },
]);