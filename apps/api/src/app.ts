import { toNodeHandler } from "better-auth/node";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import type { AppContext } from "./context.ts";
import { errorHandler, notFound, type ErrorReporter } from "./middleware/errors.ts";
import { requireDashboardOrigin } from "./middleware/origin.ts";
import { requestId, requestLogger } from "./middleware/request-id.ts";
import { dashboardRouter } from "./routes/dashboard.ts";
import { healthRouter } from "./routes/health.ts";
import { publicRouter } from "./routes/public.ts";
import { widgetFrameRouter } from "./routes/widget-frame.ts";

export function createApp(ctx: AppContext, reportError?: ErrorReporter): Express {
  const app = express();
  app.disable("x-powered-by");
  // Behind the host's proxies (TRUST_PROXY_HOPS), so req.ip is the visitor's address for
  // rate limits.
  app.set("trust proxy", ctx.env.TRUST_PROXY_HOPS);
  app.use(requestId());
  app.use(requestLogger(ctx.logger));
  app.use(helmet());

  app.use(healthRouter(ctx.db));

  const dashboardCors = cors({
    origin: new URL(ctx.env.APP_URL).origin,
    credentials: true,
    exposedHeaders: ["X-Request-Id", "X-Conversation-Id", "Content-Disposition"],
  });
  // Better Auth reads the raw body, so it is mounted before express.json().
  app.use("/api/auth", dashboardCors);
  app.all("/api/auth/*splat", toNodeHandler(ctx.auth));

  app.use(widgetFrameRouter(ctx));
  app.use("/public/v1", publicRouter(ctx));
  app.use(
    "/api/v1",
    dashboardCors,
    express.json({ limit: "200kb" }),
    requireDashboardOrigin(ctx.env.APP_URL),
    dashboardRouter(ctx),
  );

  app.use(notFound);
  app.use(errorHandler(ctx.logger, reportError));
  return app;
}
