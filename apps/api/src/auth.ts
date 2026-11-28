// Login, businesses (Better Auth "organizations"), staff invites and roles.
import type { Database } from "@support-desk/db";
import { schema } from "@support-desk/db";
import type { ServerEnv } from "@support-desk/shared";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import {
  adminAc,
  defaultStatements,
  memberAc,
  ownerAc,
} from "better-auth/plugins/organization/access";
import { count, eq } from "drizzle-orm";
import type { FileStorage } from "./lib/storage.ts";
import type { Mailer } from "./lib/mailer.ts";
import { createDefaultBot } from "./services/bots.ts";

/** The account that owns the three demo businesses; the only one allowed more than one. */
export const DEMO_OWNER_EMAIL = "demo-owner@demo.example.com";

// Better Auth's own permissions (managing members and invites). Owner and admin keep its
// defaults; agents get the plain member permissions. Our API checks roles separately.
const ac = createAccessControl(defaultStatements);
const roles = {
  owner: ac.newRole({ ...ownerAc.statements }),
  admin: ac.newRole({ ...adminAc.statements }),
  agent: ac.newRole({ ...memberAc.statements }),
};

// Everyone who clicks "Try the demo" shares one guest login, so it must stay usable: its
// password, profile and memberships cannot change, and it cannot send invite emails.
const DEMO_LOCKED_PATHS = new Set([
  "/change-password",
  "/change-email",
  "/set-password",
  "/update-user",
  "/delete-user",
  "/revoke-sessions",
  "/revoke-other-sessions",
  "/organization/create",
  "/organization/update",
  "/organization/delete",
  "/organization/leave",
  "/organization/invite-member",
  "/organization/cancel-invitation",
  "/organization/remove-member",
  "/organization/update-member-role",
]);

export interface AuthDeps {
  db: Database;
  env: ServerEnv;
  mailer: Mailer;
  storage: FileStorage;
}

export function createAuth({ db, env, mailer, storage }: AuthDeps) {
  return betterAuth({
    appName: "Support Desk",
    baseURL: env.BETTER_AUTH_URL ?? env.API_URL,
    basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET,
    // Only the origin: a trailing "/" or a path pasted into APP_URL must not break logins.
    trustedOrigins: [new URL(env.APP_URL).origin],
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        organization: schema.organization,
        member: schema.member,
        invitation: schema.invitation,
      },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      sendResetPassword: async ({ user, url }) => {
        await mailer.send({
          to: [user.email],
          subject: "Reset your Support Desk password",
          text: `Open this link to choose a new password (it works once, for one hour):\n${url}`,
        });
      },
    },
    rateLimit: {
      enabled: env.NODE_ENV !== "test",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-up/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 60, max: 3 },
      },
    },
    advanced: { database: { generateId: "uuid" } },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (env.DEMO_MODE && ctx.path === "/sign-up/email") {
          const email = (ctx.body as { email?: string } | undefined)?.email;
          if (email !== DEMO_OWNER_EMAIL && email !== env.DEMO_GUEST_EMAIL) {
            throw new APIError("FORBIDDEN", {
              message:
                'Public sign-ups are disabled on this demo. Click "Try the demo" to explore.',
            });
          }
        }
        if (!DEMO_LOCKED_PATHS.has(ctx.path)) return;
        const session = await getSessionFromCtx(ctx);
        if (session?.user.email === env.DEMO_GUEST_EMAIL) {
          throw new APIError("FORBIDDEN", {
            message: "The demo account can't change this. Create your own account to try it.",
          });
        }
      }),
    },
    plugins: [
      organization({
        ac,
        roles,
        creatorRole: "owner",
        // One business per account (the demo owner holds the three demo businesses).
        organizationLimit: async (user) => {
          if (user.email === DEMO_OWNER_EMAIL) return false;
          const [row] = await db
            .select({ n: count() })
            .from(schema.member)
            .where(eq(schema.member.userId, user.id));
          return (row?.n ?? 0) >= 1;
        },
        invitationExpiresIn: 7 * 24 * 60 * 60,
        sendInvitationEmail: async ({ id, email, role, organization: org, inviter }) => {
          await mailer.send({
            to: [email],
            subject: `${inviter.user.name} invited you to ${org.name} on Support Desk`,
            text: `You've been invited to join ${org.name} as ${role}.\n\nAccept the invitation:\n${env.APP_URL}/accept-invitation/${id}\n\nThe link works for 7 days.`,
          });
        },
        organizationHooks: {
          afterCreateOrganization: async ({ organization: org }) => {
            await createDefaultBot(db, { id: org.id, name: org.name });
          },
          beforeDeleteOrganization: async ({ organization: org }) => {
            await storage.deletePrefix(`${org.id}/`);
          },
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
