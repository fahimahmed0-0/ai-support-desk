import type { RequestHandler } from "express";
import { HttpError } from "./errors.ts";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Every change to dashboard data must come from the dashboard's own origin. With
 * SameSite=Lax cookies, this stops another site from making changes as a logged-in user.
 */
export function requireDashboardOrigin(appUrl: string): RequestHandler {
  const allowed = new URL(appUrl).origin;
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    if (req.get("origin") !== allowed) {
      throw new HttpError(403, "bad_origin", "Request did not come from the dashboard");
    }
    next();
  };
}
