// Every error leaves the API shaped { error: { code, message } }.
import type { ErrorRequestHandler, RequestHandler } from "express";
import { MulterError } from "multer";
import { ZodError } from "zod";
import type { Logger } from "../logger.ts";

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }
}

/** Sends unexpected errors to Sentry (or anywhere else) when configured. */
export type ErrorReporter = (error: unknown) => void;

export const notFound: RequestHandler = (req, _res, next) => {
  next(new HttpError(404, "not_found", `No route for ${req.method} ${req.path}`));
};

export function errorHandler(logger: Logger, report?: ErrorReporter): ErrorRequestHandler {
  return (error: unknown, req, res, next) => {
    // A stream that already started cannot change its status; just end it.
    if (res.headersSent) {
      res.end();
      return;
    }
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    if (error instanceof ZodError) {
      res.status(400).json({
        error: {
          code: "validation_error",
          message: error.issues
            .map((i) => `${i.path.join(".") || "body"}: ${i.message}`)
            .join("; "),
        },
      });
      return;
    }
    if (error instanceof MulterError) {
      const tooBig = error.code === "LIMIT_FILE_SIZE";
      res.status(tooBig ? 413 : 400).json({
        error: {
          code: tooBig ? "file_too_large" : "invalid_upload",
          message: tooBig ? "Files can be up to 10 MB" : 'Upload one file in the "file" field',
        },
      });
      return;
    }
    // express.json() reports malformed JSON with status 400 and type "entity.parse.failed".
    if (isBodyParseError(error)) {
      res
        .status(400)
        .json({ error: { code: "invalid_json", message: "Request body is not valid JSON" } });
      return;
    }
    logger.error({ err: error, requestId: req.id }, "unhandled error");
    report?.(error);
    res.status(500).json({ error: { code: "internal_error", message: "Something went wrong" } });
    void next;
  };
}

function isBodyParseError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { type?: unknown }).type === "entity.parse.failed"
  );
}
