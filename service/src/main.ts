import { ConfigError, loadConfig } from "./config.js";
import { createDb, waitForDb } from "./store/db.js";
import { migrateToLatest } from "./store/migrate.js";
import { buildServer } from "./server.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const db = createDb(config.dbUrl);
  const { app } = await buildServer({ db, config, logger: { level: config.logLevel } });

  await waitForDb(db);
  const applied = await migrateToLatest(db);
  app.log.info({ applied }, "database ready");

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "shutting down");
    await app.close();
    await db.destroy();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  await app.listen({ host: "0.0.0.0", port: config.port });
}

main().catch((err: unknown) => {
  // Config errors are expected operator mistakes: print them plainly, no stack.
  console.error(err instanceof ConfigError ? err.message : err);
  process.exit(1);
});
