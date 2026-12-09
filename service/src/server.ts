import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { ping, type Db } from "./store/db.js";

export type ServerDeps = {
  db: Db;
  logger?: FastifyServerOptions["logger"];
};

export function buildServer({ db, logger = false }: ServerDeps): FastifyInstance {
  // Runs behind the owner's TLS-terminating reverse proxy (007 R1.6).
  const app = Fastify({ logger, trustProxy: true });

  // Liveness + DB check for monitoring and orchestration (007 R1.5).
  app.get("/healthz", async (_req, reply) => {
    const dbOk = await ping(db);
    return reply.code(dbOk ? 200 : 503).send({ status: dbOk ? "ok" : "degraded", db: dbOk });
  });

  return app;
}
