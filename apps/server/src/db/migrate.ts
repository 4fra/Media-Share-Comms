import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { loadEnv } from "../config/env.js";
import { createDatabase, type AppDatabase } from "./index.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function resolveMigrationsFolder(): string {
  // Works both from src/db (tsx) and dist/db (compiled JS)
  return path.resolve(__dirname, "../../drizzle");
}

export async function runMigrations(db: AppDatabase): Promise<void> {
  const migrationsFolder = resolveMigrationsFolder();
  await migrate(db, { migrationsFolder });
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  const env = loadEnv();
  const dbCtx = createDatabase(env.DATABASE_URL);
  runMigrations(dbCtx.db)
    .then(() => {
      console.log("[db:migrate] Migrations applied successfully.");
    })
    .catch((err: unknown) => {
      console.error("[db:migrate] Migration failed:", err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await dbCtx.close();
    });
}
