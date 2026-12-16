import { buildApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { createDatabase } from "./db/index.js";

async function start(): Promise<void> {
  const env = loadEnv();
  const dbContext = createDatabase(env.DATABASE_URL);
  const app = await buildApp({ env, dbContext });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "Shutting down server...");
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, "Error during graceful shutdown");
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({
    host: env.HOST,
    port: env.PORT,
  });
}

start().catch((err: unknown) => {
  console.error("[server] Fatal startup error:", err);
  process.exit(1);
});
