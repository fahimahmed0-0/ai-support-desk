// Owner and staff emails: Resend in production, printed to the console in development.
import type { Logger } from "../logger.ts";

export interface Email {
  to: string[];
  subject: string;
  text: string;
}

export interface Mailer {
  send(email: Email): Promise<void>;
}

export function createConsoleMailer(): Mailer {
  return {
    async send(email) {
      // Local development only (no RESEND_API_KEY): the plan prints emails to the console.
      console.log(
        `\n--- email to ${email.to.join(", ")} ---\n${email.subject}\n\n${email.text}\n---\n`,
      );
    },
  };
}

export function createResendMailer(apiKey: string, from: string, logger: Logger): Mailer {
  return {
    async send(email) {
      if (email.to.length === 0) return;
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: email.to, subject: email.subject, text: email.text }),
      });
      if (!response.ok) {
        // Logged without the email body, which can hold visitor details.
        logger.error({ status: response.status, subject: email.subject }, "email failed");
      }
    },
  };
}

/** Collects emails instead of sending them. Used by tests. */
export function createMemoryMailer(): Mailer & { sent: Email[] } {
  const sent: Email[] = [];
  return {
    sent,
    async send(email) {
      sent.push(email);
    },
  };
}
