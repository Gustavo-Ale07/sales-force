const preset = require("jest-expo/jest-preset");

/** @type {import('jest').Config} */
module.exports = {
  preset: "jest-expo",
  testMatch: ["<rootDir>/src/**/*.test.{ts,tsx}"],
  // lucide-react-native / react-native-svg ship untranspiled sources: let Babel transform them (icons are Lucide, see src/ui/icons.tsx).
  transformIgnorePatterns: [
    preset.transformIgnorePatterns[0].replace("(?!(", "(?!(lucide-react-native|react-native-svg|"),
    ...preset.transformIgnorePatterns.slice(1),
  ],
  // Jest picks the ESM (.mjs) build via the package "exports"; force the CommonJS build.
  moduleNameMapper: { "^lucide-react-native$": "<rootDir>/node_modules/lucide-react-native/dist/cjs/lucide-react-native.js" },
  // The UI suites mount real FlatLists and wait out VirtualizedList's internal timers; under CPU load (CI,
  // parallel workers, a concurrent reviewer) a single test can exceed Jest's 5 s default without any defect.
  testTimeout: 20000,
};
