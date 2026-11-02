import { describe, expect, it } from "vitest";
import { isRetryable, ProviderHttpError, withBackup, withRetries } from "../src/ai/resilience.ts";
import { collect, request, scriptedProvider } from "./helpers.ts";

const rateLimited = () => new ProviderHttpError("gemini", 429, "slow down");
const badRequest = () => new ProviderHttpError("gemini", 400, "bad request");

describe("isRetryable", () => {
  it("retries rate limits, server errors and network failures, not bad requests", () => {
    expect(isRetryable(rateLimited())).toBe(true);
    expect(isRetryable(new ProviderHttpError("gemini", 503, ""))).toBe(true);
    expect(isRetryable(new TypeError("fetch failed"))).toBe(true);
    expect(isRetryable(badRequest())).toBe(false);
  });
});

describe("withRetries", () => {
  it("retries a rate-limited call until it succeeds", async () => {
    const provider = scriptedProvider("gemini", [rateLimited(), rateLimited(), "ok"]);
    const { text } = await collect(withRetries(provider, 2, 0).streamAnswer(request()));
    expect(text).toBe("answer from gemini");
    expect(provider.calls).toBe(3);
  });

  it("gives up after the last retry and does not retry a bad request", async () => {
    const limited = scriptedProvider("gemini", [rateLimited(), rateLimited(), rateLimited()]);
    await expect(collect(withRetries(limited, 2, 0).streamAnswer(request()))).rejects.toMatchObject(
      { status: 429 },
    );
    expect(limited.calls).toBe(3);

    const bad = scriptedProvider("gemini", [badRequest(), "ok"]);
    await expect(collect(withRetries(bad, 2, 0).streamAnswer(request()))).rejects.toMatchObject({
      status: 400,
    });
    expect(bad.calls).toBe(1);
  });
});

describe("withBackup", () => {
  it("switches to the backup when the main provider fails before any text", async () => {
    const primary = scriptedProvider("gemini", [rateLimited()]);
    const backup = scriptedProvider("cloudflare", ["ok"]);
    const { result } = await collect(withBackup(primary, backup).streamAnswer(request()));
    expect(result.provider).toBe("cloudflare");
  });

  it("never switches once text has reached the visitor", async () => {
    const primary = scriptedProvider("gemini", [{ textThenError: rateLimited() }]);
    const backup = scriptedProvider("cloudflare", ["ok"]);
    await expect(
      collect(withBackup(primary, backup).streamAnswer(request())),
    ).rejects.toMatchObject({ status: 429 });
    expect(backup.calls).toBe(0);
  });
});
