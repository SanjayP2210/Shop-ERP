import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/", "coverage/", "src/generated/"] },
  eslint.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  { languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } } },
  { files: ["**/*.js"], extends: [tseslint.configs.disableTypeChecked] },
  {
    // Business modules reach the database only through TenantDatabase.
    files: ["src/modules/**/*.ts"],
    ignores: ["src/modules/{access,auth,tenants}/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ group: ["**/database/database.*"], message: "Use TenantDatabase (tenant-database.ts)." }] },
      ],
    },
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
