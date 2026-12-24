// Builds a migrated template database once; each test file then clones it.
import { spawnSync } from "node:child_process";
import { TEMPLATE_DATABASE, databaseUrl, withServer } from "./database.ts";

await withServer(async (client) => {
  await client.query(`DROP DATABASE IF EXISTS ${TEMPLATE_DATABASE}`);
  await client.query(`CREATE DATABASE ${TEMPLATE_DATABASE}`);
});

const result = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
  env: { ...process.env, MIGRATION_DATABASE_URL: databaseUrl(TEMPLATE_DATABASE) },
  encoding: "utf8",
});
if (result.status !== 0) {
  console.error(result.stdout, result.stderr);
  process.exit(1);
}
