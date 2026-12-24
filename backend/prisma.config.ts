import { defineConfig } from "prisma/config";

// The Prisma CLI does not load .env files itself.
try {
  process.loadEnvFile();
} catch {
  // No .env file: variables come from the environment.
}

export default defineConfig({
  schema: "prisma/schema",
  migrations: { path: "prisma/migrations", seed: "tsx prisma/seed.ts" },
  datasource: {
    // The schema owner. The application itself connects with the restricted DATABASE_URL.
    // Optional here because validate, format and generate need no database.
    url: process.env.MIGRATION_DATABASE_URL ?? "",
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
