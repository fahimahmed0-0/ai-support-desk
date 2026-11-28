import { type Database, pingDb } from "@support-desk/db";
import { Router } from "express";
import { HttpError } from "../middleware/errors.ts";

export function healthRouter(db: Database): Router {
  const router = Router();

  // The process is up. Used by the host's liveness check (and Vercel's /api proxy).
  router.get(["/health", "/api/health"], (_req, res) => {
    res.json({ status: "ok" });
  });

  // The database answers. Used before sending traffic to a new instance.
  router.get(["/ready", "/api/ready"], async (_req, res) => {
    try {
      await pingDb(db);
    } catch {
      throw new HttpError(503, "not_ready", "Database is not answering");
    }
    res.json({ status: "ready" });
  });

  return router;
}
