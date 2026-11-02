// The two actions the bot can take. The chat service validates every call with these
// Zod schemas before saving a lead or moving a chat to the inbox.
import { z } from "zod";
import type { ToolSpec } from "./provider.ts";

// Models often fill fields the visitor did not give with "" or null (Gemini does);
// those count as "not given", not as invalid values.
const given = (value: unknown) =>
  value === null || (typeof value === "string" && value.trim() === "")
    ? undefined
    : typeof value === "string"
      ? value.trim()
      : value;

export const captureLeadInput = z
  .object({
    name: z.preprocess(given, z.string().min(1).max(200)),
    phone: z.preprocess(given, z.string().max(50).optional()),
    email: z.preprocess(given, z.email().max(320).optional()),
    preferred_time: z.preprocess(given, z.string().max(200).optional()),
    note: z.preprocess(given, z.string().max(2000).optional()),
  })
  .refine((lead) => lead.phone || lead.email, { message: "phone or email is required" });

export const requestHumanInput = z.object({
  reason: z.string().min(1).max(500),
});

export const CAPTURE_LEAD: ToolSpec = {
  name: "capture_lead",
  description:
    "Save the visitor's contact details so the business can call or email them back. Use only after the visitor has given their name and a phone number or email.",
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "The visitor's name" },
      phone: { type: "string", description: "Phone number, if given" },
      email: { type: "string", description: "Email address, if given" },
      preferred_time: { type: "string", description: "When they would like to be contacted" },
      note: { type: "string", description: "What they need, in one or two sentences" },
    },
    required: ["name"],
    additionalProperties: false,
  },
};

export const REQUEST_HUMAN: ToolSpec = {
  name: "request_human",
  description:
    "Hand the chat to a staff member. Use when the visitor asks for a person, is upset, or you cannot help.",
  parameters: {
    type: "object",
    properties: {
      reason: { type: "string", description: "Why a person is needed, in one sentence" },
    },
    required: ["reason"],
    additionalProperties: false,
  },
};

export const SUPPORT_TOOLS: ToolSpec[] = [CAPTURE_LEAD, REQUEST_HUMAN];
