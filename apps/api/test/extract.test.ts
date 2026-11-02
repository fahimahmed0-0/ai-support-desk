import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { detectUploadKind } from "../src/lib/file-type.ts";
import { extractText, PermanentIngestError } from "../src/services/extract.ts";
import { createBusiness, createTestContext, type TestContext } from "./context.ts";
import { makeDocx, makePdf } from "./fixtures.ts";

describe("reading real PDF and Word files", () => {
  it("extracts the text of a PDF", async () => {
    const pdf = makePdf(["Sunrise Bakery price list", "Sourdough loaf costs 180 rupees"]);
    expect(detectUploadKind(pdf, "prices.pdf")).toBe("pdf");
    const text = await extractText("pdf", pdf);
    expect(text).toContain("Sourdough loaf costs 180 rupees");
  });

  it("explains a scanned PDF with no text instead of failing silently", async () => {
    await expect(extractText("pdf", makePdf([]))).rejects.toThrow(
      new PermanentIngestError(
        "This PDF looks like a scanned image with no text. Upload a PDF with selectable text, or paste the text as an FAQ entry.",
      ),
    );
  });

  it("extracts the text of a Word document", async () => {
    const docx = makeDocx(["Delivery", "We deliver within 8 km of the bakery for 50 rupees."]);
    expect(detectUploadKind(docx, "delivery.docx")).toBe("docx");
    const text = await extractText("docx", docx);
    expect(text).toContain("We deliver within 8 km of the bakery for 50 rupees.");
  });

  it("explains a damaged PDF", async () => {
    const broken = Buffer.from("%PDF-1.4\nthis is not really a pdf", "latin1");
    await expect(extractText("pdf", broken)).rejects.toBeInstanceOf(PermanentIngestError);
  });
});

describe("uploading PDF and Word files through the API", () => {
  let t: TestContext;
  let business: Awaited<ReturnType<typeof createBusiness>>;

  beforeAll(async () => {
    t = await createTestContext();
    business = await createBusiness(t, "files");
  });

  afterAll(async () => {
    await t.close();
  });

  it("a PDF and a DOCX become searchable chunks; a scanned PDF fails with a plain message", async () => {
    const upload = (buffer: Buffer, name: string) =>
      business.owner.agent
        .post("/api/v1/sources")
        .set("Origin", "http://app.test")
        .attach("file", buffer, name);

    const pdf = await upload(
      makePdf(["Opening hours", "We open at seven every weekday morning."]),
      "hours.pdf",
    );
    expect(pdf.body).toMatchObject({ status: "ready", mime: "application/pdf" });
    expect(pdf.body.chunkCount).toBeGreaterThan(0);

    const docx = await upload(
      makeDocx(["Refunds", "Refunds are given within 24 hours of purchase."]),
      "refunds.docx",
    );
    expect(docx.body).toMatchObject({ status: "ready" });

    const scanned = await upload(makePdf([]), "scan.pdf");
    expect(scanned.body.status).toBe("failed");
    expect(scanned.body.error).toContain("scanned image");

    const search = await business.owner.post("/api/v1/search-test", {
      question: "refunds given within hours",
    });
    expect(search.body.hits[0].title).toBe("refunds.docx");
  });
});
