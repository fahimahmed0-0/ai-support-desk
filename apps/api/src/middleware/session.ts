// Dashboard access: who is logged in, which business they act for, and their role there.
// org_id always comes from here (the session), never from the request body.
import { schema } from "@support-desk/db";
import type { MemberRole } from "@support-desk/shared";
import { fromNodeHeaders } from "better-auth/node";
import { and, asc, eq } from "drizzle-orm";
import type { RequestHandler } from "express";
import type { AppContext } from "../context.ts";
import { HttpError } from "./errors.ts";

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  activeOrganizationId: string | null;
}

export interface Membership {
  orgId: string;
  userId: string;
  role: MemberRole;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express's own extension point
  namespace Express {
    interface Request {
      user?: SessionUser;
      member?: Membership;
    }
  }
}

export function requireUser(ctx: AppContext): RequestHandler {
  return async (req, _res, next) => {
    const session = await ctx.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) throw new HttpError(401, "unauthenticated", "Please log in");
    req.user = {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      activeOrganizationId:
        (session.session as { activeOrganizationId?: string | null }).activeOrganizationId ?? null,
    };
    next();
  };
}

/** The business the user acts for: the session's active one, else their only membership. */
export function requireMember(ctx: AppContext): RequestHandler {
  return async (req, _res, next) => {
    const user = req.user;
    if (!user) throw new HttpError(401, "unauthenticated", "Please log in");
    const memberships = await ctx.db
      .select({ orgId: schema.member.organizationId, role: schema.member.role })
      .from(schema.member)
      .where(
        and(
          eq(schema.member.userId, user.id),
          user.activeOrganizationId
            ? eq(schema.member.organizationId, user.activeOrganizationId)
            : undefined,
        ),
      )
      .orderBy(asc(schema.member.createdAt))
      .limit(1);
    const membership = memberships[0];
    if (!membership) throw new HttpError(403, "no_business", "Create or join a business first");
    req.member = { orgId: membership.orgId, userId: user.id, role: membership.role as MemberRole };
    next();
  };
}

/** Checked on the server for every dashboard route, never only in the UI. */
export function requireRole(...roles: MemberRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.member || !roles.includes(req.member.role)) {
      throw new HttpError(403, "forbidden", "Your role does not allow this");
    }
    next();
  };
}
