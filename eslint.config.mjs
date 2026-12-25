import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "coverage/**",
      "out/**",
      "next-env.d.ts",
      "wireframes/**",
    ],
  },
  ...nextVitals,
  ...nextTypescript,
  {
    // Baseline (decision 013): rules the existing code breaks in many places
    // report as warnings, so `npm run lint` passes today and new errors fail.
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
      "react/no-unescaped-entities": "warn",
      // New errors in eslint-config-next 16 (decision 044). The React Compiler
      // needs these patterns gone; it is not turned on here.
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
      "react-hooks/immutability": "warn",
    },
  },
  {
    // Test files load Vitest's types with a triple-slash reference.
    files: ["**/*.test.ts", "**/*.test.tsx"],
    rules: {
      "@typescript-eslint/triple-slash-reference": "off",
    },
  },
];

export default eslintConfig;
