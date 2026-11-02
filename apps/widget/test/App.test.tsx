import type { ChatStreamEvent, MessageDto, WidgetConfigDto } from "@support-desk/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WidgetClient } from "../src/api.ts";
import { App, type Layout } from "../src/App.tsx";
import { parseFrameMessage, parseHostInfo } from "../src/protocol.ts";

const message = (over: Partial<MessageDto>): MessageDto => ({
  id: crypto.randomUUID(),
  role: "bot",
  content: "",
  citations: [],
  answerStatus: null,
  incomplete: false,
  rating: null,
  createdAt: new Date().toISOString(),
  ...over,
});

const baseConfig: WidgetConfigDto = {
  name: "Sunrise assistant",
  welcomeMessage: "Hi! How can I help?",
  brandColor: "#d97706",
  brandTextColor: "#1C1917",
  launcherLabel: "Ask Sunrise",
  starterQuestions: ["What are your opening hours?", "Do you deliver?"],
  isOpenNow: true,
  hoursText: null,
  retentionDays: 90,
  turnstileSiteKey: null,
};

function fakeClient(script: ChatStreamEvent[][], config: Partial<WidgetConfigDto> = {}) {
  const sent: string[] = [];
  const client = {
    sent,
    config: async () => ({ ...baseConfig, ...config }),
    start: vi.fn(async () => ({ conversationId: "c1", token: "t1" })),
    messages: vi.fn(async () => ({
      status: "human" as const,
      messages: [message({ role: "agent", content: "Hi, Sam here" })],
    })),
    send: async (_s: unknown, text: string, onEvent: (e: ChatStreamEvent) => void) => {
      sent.push(text);
      for (const event of script.shift() ?? []) onEvent(event);
    },
    handoff: async () => ({
      status: "waiting_human" as const,
      message: message({ content: "I've asked a team member to join this chat." }),
    }),
    rateAnswer: vi.fn(async () => {}),
    contact: vi.fn(async () => {}),
  };
  return client satisfies WidgetClient;
}

const page = () => "https://shop.test/contact";

async function openChat() {
  fireEvent.click(await screen.findByText("Ask Sunrise"));
}

function type(text: string) {
  fireEvent.input(screen.getByLabelText("Your message"), { target: { value: text } });
  fireEvent.submit(screen.getByLabelText("Your message").closest("form")!);
}

describe("widget", () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it("opens from the labelled bubble and shows the welcome, AI notice and starters", async () => {
    render(<App client={fakeClient([])} publicKey="pk_test" pageUrl={page} />);
    await openChat();
    expect(screen.getByRole("dialog", { name: "Sunrise assistant" })).toBeTruthy();
    expect(screen.getByRole("log")).toBeTruthy();
    expect(screen.getAllByText("Hi! How can I help?").length).toBeGreaterThan(0);
    expect(screen.getByText(/chatting with an AI helper/).textContent).toContain(
      "kept for 90 days",
    );
    expect(screen.getByText("Do you deliver?")).toBeTruthy();
  });

  it("shows a greeting once; dismissing it is remembered", async () => {
    const first = render(<App client={fakeClient([])} publicKey="pk_test" pageUrl={page} />);
    fireEvent.click(await screen.findByLabelText("Dismiss greeting"));
    expect(screen.queryByLabelText("Dismiss greeting")).toBeNull();
    first.unmount();
    render(<App client={fakeClient([])} publicKey="pk_test" pageUrl={page} />);
    await screen.findByText("Ask Sunrise");
    expect(screen.queryByLabelText("Dismiss greeting")).toBeNull();
  });

  it("a starter question is sent as the visitor's question, with the page address", async () => {
    const client = fakeClient([
      [
        {
          type: "visitor_message",
          message: message({ role: "visitor", content: "Do you deliver?" }),
        },
      ],
    ]);
    render(<App client={client} publicKey="pk_test" pageUrl={page} />);
    await openChat();
    fireEvent.click(screen.getByText("Do you deliver?"));
    await waitFor(() => expect(client.sent).toEqual(["Do you deliver?"]));
    expect(client.start).toHaveBeenCalledWith(
      expect.any(String),
      "https://shop.test/contact",
      undefined,
    );
    expect(screen.queryByText("What are your opening hours?")).toBeNull();
  });

  it("streams an answer, shows its sources and rates that answer", async () => {
    const visitor = message({ role: "visitor", content: "When do you open?" });
    const final = message({
      content: "We open at 8am [1].",
      answerStatus: "answered",
      citations: [{ index: 1, chunkId: "k", sourceId: "s", title: "Opening hours" }],
    });
    const client = fakeClient([
      [
        { type: "visitor_message", message: visitor },
        { type: "token", text: "We open " },
        { type: "token", text: "at 8am [1]." },
        { type: "done", message: final, conversationStatus: "bot", suggestHuman: false },
      ],
    ]);
    render(<App client={client} publicKey="pk_test" pageUrl={page} />);
    await openChat();
    type("When do you open?");
    await waitFor(() => expect(screen.getByText("Opening hours")).toBeTruthy());
    expect(screen.getByText("We open at 8am.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Yes, helpful"));
    await waitFor(() => expect(screen.getByText("Thanks for telling us!")).toBeTruthy());
    expect(client.rateAnswer).toHaveBeenCalledWith(
      { conversationId: "c1", token: "t1" },
      final.id,
      1,
    );
  });

  it("renders answers as text, never HTML", async () => {
    const final = message({
      content: '<img src=x onerror="alert(1)"> hello',
      answerStatus: "answered",
    });
    const client = fakeClient([
      [
        { type: "visitor_message", message: message({ role: "visitor", content: "hi" }) },
        { type: "done", message: final, conversationStatus: "bot", suggestHuman: false },
      ],
    ]);
    const { container } = render(<App client={client} publicKey="pk_test" pageUrl={page} />);
    await openChat();
    type("hi");
    await waitFor(() => expect(screen.getByText(/onerror/)).toBeTruthy());
    expect(container.querySelector("img")).toBeNull();
  });

  it("hands off to a person and shows the waiting state", async () => {
    render(<App client={fakeClient([])} publicKey="pk_test" pageUrl={page} />);
    await openChat();
    fireEvent.click(screen.getByText("Talk to a person"));
    await waitFor(() =>
      expect(screen.getByText("Waiting for the team. They'll reply here.")).toBeTruthy(),
    );
    expect(screen.getByText("I've asked a team member to join this chat.")).toBeTruthy();
    expect(screen.queryByText(/team is offline/)).toBeNull();
  });

  it("when the team is offline, asks for an email after a handoff", async () => {
    const client = fakeClient([], { isOpenNow: false, hoursText: "Mon–Fri 9:00–17:00" });
    render(<App client={client} publicKey="pk_test" pageUrl={page} />);
    await openChat();
    expect(screen.getByText("Our team is away right now")).toBeTruthy();
    fireEvent.click(screen.getByText("Talk to a person"));
    const field = await screen.findByLabelText("Your email");
    fireEvent.input(field, { target: { value: "sam@example.com" } });
    fireEvent.submit(field.closest("form")!);
    await waitFor(() => expect(screen.getByText("Thanks! The team will email you.")).toBeTruthy());
    expect(client.contact).toHaveBeenCalledWith(expect.anything(), "sam@example.com");
  });

  it("shows an error from the stream, such as the rate limit", async () => {
    const client = fakeClient([
      [{ type: "error", code: "rate_limited", message: "Please wait a few minutes." }],
    ]);
    render(<App client={client} publicKey="pk_test" pageUrl={page} />);
    await openChat();
    type("hello");
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Please wait a few minutes."),
    );
  });

  it("tells the loader its size, and closes with Escape", async () => {
    const layouts: Layout[] = [];
    render(
      <App
        client={fakeClient([])}
        publicKey="pk_test"
        pageUrl={page}
        onLayout={(l) => layouts.push(l)}
      />,
    );
    await openChat();
    expect(layouts.at(0)?.open).toBe(false);
    expect(layouts.at(-1)?.open).toBe(true);
    fireEvent.keyDown(screen.getByLabelText("Your message"), { key: "Escape" });
    await screen.findByText("Ask Sunrise");
    expect(layouts.at(-1)?.open).toBe(false);
  });
});

describe("frame messages", () => {
  it("accepts only well-formed messages from the frame", () => {
    expect(parseFrameMessage({ type: "sd:ready" })).toEqual({ type: "sd:ready" });
    expect(parseFrameMessage({ type: "sd:size", open: false, width: 200, height: 80 })).toEqual({
      type: "sd:size",
      open: false,
      width: 200,
      height: 80,
    });
    for (const junk of [
      null,
      "sd:ready",
      { type: "sd:size", open: "yes", width: 1, height: 1 },
      { type: "sd:size", open: true, width: -1, height: 1 },
      { type: "sd:size", open: true, width: Infinity, height: 1 },
      { type: "other" },
    ]) {
      expect(parseFrameMessage(junk)).toBeNull();
    }
  });

  it("accepts only http(s) page addresses from the website", () => {
    expect(
      parseHostInfo({ type: "sd:host", pageUrl: "https://shop.test/a", mobile: true }),
    ).toEqual({ type: "sd:host", pageUrl: "https://shop.test/a", mobile: true });
    for (const junk of [
      { type: "sd:host", pageUrl: "javascript:alert(1)", mobile: false },
      { type: "sd:host", pageUrl: "not a url", mobile: false },
      { type: "sd:host", pageUrl: `https://x.test/${"a".repeat(2000)}`, mobile: false },
      { type: "sd:host", pageUrl: "https://shop.test", mobile: "no" },
    ]) {
      expect(parseHostInfo(junk)).toBeNull();
    }
  });
});
