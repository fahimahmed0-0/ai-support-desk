// Where the end-to-end servers run. Override the ports when the usual ones are taken,
// e.g. E2E_API_PORT=4100 E2E_APP_PORT=5273 E2E_WIDGET_PORT=5274 pnpm e2e
export const API = `http://localhost:${process.env.E2E_API_PORT ?? "4000"}`;
export const APP = `http://localhost:${process.env.E2E_APP_PORT ?? "5173"}`;
export const WIDGET = `http://localhost:${process.env.E2E_WIDGET_PORT ?? "5174"}`;

/** The widget test page for a bot, pointed at the e2e API. */
export const testPage = (publicKey: string) =>
  `${WIDGET}/?bot=${publicKey}&api=${encodeURIComponent(API)}`;
