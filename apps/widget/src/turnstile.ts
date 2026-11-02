// Cloudflare Turnstile, used only when the business has switched spam protection on.
// The script loads on demand, the first time a visitor starts a chat.

interface Turnstile {
  render(
    element: HTMLElement,
    options: { sitekey: string; callback: (token: string) => void; "error-callback": () => void },
  ): string;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let loading: Promise<void> | undefined;

function loadScript(): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loading = undefined;
      reject(new Error("The spam check could not load. Please try again."));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** Shows the check in `container` and resolves with its token once passed. */
export async function turnstileToken(siteKey: string, container: HTMLElement): Promise<string> {
  await loadScript();
  return new Promise((resolve, reject) => {
    const id = window.turnstile!.render(container, {
      sitekey: siteKey,
      callback: (token) => {
        resolve(token);
        setTimeout(() => window.turnstile?.remove(id), 0);
      },
      "error-callback": () => reject(new Error("The spam check failed. Please try again.")),
    });
  });
}
