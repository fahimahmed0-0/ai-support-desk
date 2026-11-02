import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createDb, pingDb } from "../src/index.ts";

describe("pglite mode", () => {
  const root = mkdtempSync(path.join(tmpdir(), "sd-pglite-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("creates missing parent folders, as on a fresh checkout (pglite:.data/pglite)", async () => {
    const handle = createDb(`pglite:${path.join(root, "not-yet", "created", "pglite")}`);
    await handle.migrate();
    await expect(pingDb(handle.db)).resolves.toBeUndefined();
    await handle.close();
  });
});
