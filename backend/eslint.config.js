import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

const BUSINESS_CONNECTION = {
  group: ["**/database/database.*"],
  message: "Use TenantDatabase (tenant-database.ts), or PlatformDatabase in the platform module.",
};
/** It is not limited to one business. Inside the module, its files import each other by "./". */
const PLATFORM_CONNECTION = { group: ["**/platform/platform-*"], message: "Import from platform/index.ts." };

export default tseslint.config(
  { ignores: ["dist/", "coverage/", "src/generated/"] },
  eslint.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  { languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } } },
  { files: ["**/*.js"], extends: [tseslint.configs.disableTypeChecked] },
  {
    files: ["src/**/*.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: [PLATFORM_CONNECTION] }] },
  },
  {
    // Business modules reach the database only through TenantDatabase, and the platform only through its own connection.
    files: ["src/modules/**/*.ts"],
    ignores: ["src/modules/{access,auth,tenants}/**"],
    rules: { "no-restricted-imports": ["error", { patterns: [PLATFORM_CONNECTION, BUSINESS_CONNECTION] }] },
  },
  {
    // node:test returns promises that the runner awaits, and pg rows and HTTP bodies are untyped.
    files: ["test/**/*.ts"],
    rules: {
      "@typescript-eslint/no-floating-promises": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-call": "off",
    },
  },
);
