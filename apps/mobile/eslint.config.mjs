import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "node_modules", ".expo", "android", "ios", "*.config.js"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.jest, fetch: "readonly", __DEV__: "readonly" } },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      // Every field goes through the one that carries the brand selection color.
      "no-restricted-imports": ["error", { paths: [{ name: "react-native", importNames: ["TextInput"], message: "Use TextInput from ./text-input." }] }],
    },
  },
  { files: ["src/ui/text-input.tsx"], rules: { "no-restricted-imports": "off" } },
);
