import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "../config/env.js";
import { createDatabase } from "./index.js";
import { runMigrations } from "./migrate.js";
import { runSeed } from "./seed.js";

const __filename = fileURLToPath(import.meta.url);

export async function runBootstrap(): Promise<void> {
  const env = loadEnv();
  const dbCtx = createDatabase(env.DATABASE_URL);
  try {
    await runMigrations(dbCtx.db);
    const seedResult = await runSeed(dbCtx.db, env);
    console.log(
      "[db:bootstrap] Migrations and seed ready:",
      JSON.stringify(seedResult),
    );
  } finally {
    await dbCtx.close();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  runBootstrap().catch((err: unknown) => {
    console.error("[db:bootstrap] Failed:", err);
    process.exit(1);
  });
}
