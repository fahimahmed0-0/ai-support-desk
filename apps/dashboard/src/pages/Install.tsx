import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Badge,
  Button,
  Card,
  ErrorText,
  Field,
  PageHeader,
  Spinner,
  Textarea,
} from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { useMe } from "../lib/me.ts";

interface InstallDto {
  publicKey: string;
  snippet: string;
  testPageUrl: string;
  allowedOrigins: string[];
  isLive: boolean;
}

export function Install() {
  const { data: me } = useMe();
  const queryClient = useQueryClient();
  const install = useQuery({
    queryKey: ["install"],
    queryFn: () => api<InstallDto>("/bot/install"),
  });
  const [origins, setOrigins] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (install.data) setOrigins(install.data.allowedOrigins.join("\n"));
  }, [install.data]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["install"] });
  const save = useMutation({
    mutationFn: (body: { allowedOrigins?: string[]; isLive?: boolean }) =>
      api("/bot", { method: "PATCH", body }),
    onSuccess: refresh,
  });
  const rotate = useMutation({
    mutationFn: () => api("/bot/rotate-key", { method: "POST" }),
    onSuccess: refresh,
  });

  if (install.isLoading) return <Spinner />;
  if (install.error) return <ErrorText error={install.error} />;
  const data = install.data!;
  const testOrigin = new URL(data.testPageUrl).origin;
  const saveOrigins = (list: string[]) => save.mutate({ allowedOrigins: list });

  return (
    <>
      <PageHeader
        title="Add to your website"
        description="Three steps: copy one line into your website, tell us your website's address, then switch the bot on."
      />
      <div className="max-w-3xl space-y-4">
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-medium">1. Add this line before &lt;/body&gt;</h2>
            <Button
              variant="secondary"
              onClick={() => {
                void navigator.clipboard.writeText(data.snippet);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              <Copy className="size-4" aria-hidden /> {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <pre className="overflow-x-auto rounded-md bg-gray-900 p-3 text-xs text-gray-100">
            {data.snippet}
          </pre>
        </Card>
        <Card className="space-y-3">
          <h2 className="font-medium">2. Allowed websites</h2>
          <Field
            label="One address per line"
            htmlFor="origins"
            hint="For example https://www.yourshop.com. Browsers refuse to show the chat on any other website."
          >
            <Textarea
              id="origins"
              rows={4}
              value={origins}
              onChange={(e) => setOrigins(e.target.value)}
            />
          </Field>
          <Button
            variant="secondary"
            loading={save.isPending}
            onClick={() =>
              saveOrigins(
                origins
                  .split("\n")
                  .map((o) => o.trim())
                  .filter(Boolean),
              )
            }
          >
            Save websites
          </Button>
          {!data.allowedOrigins.includes(testOrigin) && (
            <p className="text-sm text-gray-600">
              To try the chat on our test page, also add{" "}
              <button
                type="button"
                className="font-medium text-teal-700 underline"
                onClick={() => saveOrigins([...data.allowedOrigins, testOrigin])}
              >
                {testOrigin}
              </button>
              .
            </p>
          )}
        </Card>
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-medium">3. Switch it on</h2>
            <Badge color={data.isLive ? "green" : "gray"}>{data.isLive ? "Live" : "Off"}</Badge>
          </div>
          <p className="text-sm text-gray-600">
            While it is off, the chat bubble does not appear on any website.
          </p>
          {data.isLive && data.allowedOrigins.length === 0 && (
            <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
              The assistant is live but no website is listed, so it is shown nowhere yet.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button loading={save.isPending} onClick={() => save.mutate({ isLive: !data.isLive })}>
              {data.isLive ? "Switch off" : "Go live"}
            </Button>
            <a href={data.testPageUrl} target="_blank" rel="noreferrer">
              <Button variant="secondary">
                <ExternalLink className="size-4" aria-hidden /> Open the test page
              </Button>
            </a>
          </div>
        </Card>
        <ErrorText error={save.error ?? rotate.error} />
        {me?.role === "owner" && (
          <Card className="space-y-2">
            <h2 className="font-medium">Public key</h2>
            <p className="text-sm text-gray-600">
              <code className="rounded bg-gray-100 px-1.5 py-0.5">{data.publicKey}</code> identifies
              your assistant. It is not a secret. Issue a new one if someone copies your chat onto
              their site; then update the line on your website.
            </p>
            <Button
              variant="secondary"
              loading={rotate.isPending}
              onClick={() => {
                if (
                  confirm(
                    "Issue a new key? The chat stops working on your site until you paste the new line.",
                  )
                )
                  rotate.mutate();
              }}
            >
              Issue a new key
            </Button>
          </Card>
        )}
      </div>
    </>
  );
}
