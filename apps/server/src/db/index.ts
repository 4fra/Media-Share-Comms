import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";

export type AppDatabase = NodePgDatabase<typeof schema>;

export interface DatabaseContext {
  pool: pg.Pool;
  db: AppDatabase;
  checkConnection: () => Promise<boolean>;
  close: () => Promise<void>;
}

export function createDatabase(databaseUrl: string): DatabaseContext {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

  const db = drizzle(pool, { schema });

  async function checkConnection(): Promise<boolean> {
    const client = await pool.connect();
    try {
      await client.query("SELECT 1");
      return true;
    } finally {
      client.release();
    }
  }

  async function close(): Promise<void> {
    await pool.end();
  }

  return { pool, db, checkConnection, close };
}
