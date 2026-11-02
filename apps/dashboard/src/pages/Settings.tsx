import {
  type BotDto,
  type BusinessHours,
  contrastRatio,
  LIGHT_TEXT,
  readableTextColor,
  WEEKDAYS,
} from "@support-desk/shared";
import { MessageCircle } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import {
  Button,
  Card,
  ErrorText,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
  Textarea,
} from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { authClient, unwrap } from "../lib/auth.ts";
import { useMe } from "../lib/me.ts";

const DAY_LABEL = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

interface ModelsDto {
  platformDefault: string;
  models: Array<{ id: string; label: string; available: boolean }>;
}

function HoursEditor({
  value,
  onChange,
}: {
  value: BusinessHours | null;
  onChange: (v: BusinessHours | null) => void;
}) {
  if (!value) {
    return (
      <div className="text-sm text-gray-600">
        No hours set, so the team counts as always available.{" "}
        <Button
          type="button"
          variant="secondary"
          onClick={() =>
            onChange({
              timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              days: Object.fromEntries(
                (["mon", "tue", "wed", "thu", "fri"] as const).map((d) => [
                  d,
                  { open: "09:00", close: "17:00" },
                ]),
              ),
            })
          }
        >
          Set opening hours
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <Field
        label="Time zone"
        htmlFor="tz"
        hint="An IANA time zone, such as Asia/Kolkata or Europe/London."
      >
        <Input
          id="tz"
          value={value.timezone}
          onChange={(e) => onChange({ ...value, timezone: e.target.value })}
        />
      </Field>
      {WEEKDAYS.map((day) => {
        const hours = value.days[day];
        return (
          <div key={day} className="flex items-center gap-3 text-sm">
            <label className="flex w-32 items-center gap-2">
              <input
                type="checkbox"
                checked={!!hours}
                onChange={(e) => {
                  const days = { ...value.days };
                  if (e.target.checked) days[day] = { open: "09:00", close: "17:00" };
                  else delete days[day];
                  onChange({ ...value, days });
                }}
              />
              {DAY_LABEL[day]}
            </label>
            {hours ? (
              <>
                <Input
                  type="time"
                  aria-label={`${DAY_LABEL[day]} opens`}
                  className="w-32"
                  value={hours.open}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      days: { ...value.days, [day]: { ...hours, open: e.target.value } },
                    })
                  }
                />
                <span>to</span>
                <Input
                  type="time"
                  aria-label={`${DAY_LABEL[day]} closes`}
                  className="w-32"
                  value={hours.close}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      days: { ...value.days, [day]: { ...hours, close: e.target.value } },
                    })
                  }
                />
              </>
            ) : (
              <span className="text-gray-500">Closed</span>
            )}
          </div>
        );
      })}
      <Button type="button" variant="ghost" onClick={() => onChange(null)}>
        Remove opening hours
      </Button>
    </div>
  );
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/** What visitors will see, updated as the form changes (before saving). */
function WidgetPreview({ form }: { form: BotDto }) {
  const brand = HEX.test(form.brandColor) ? form.brandColor : "#0F766E";
  const text = readableTextColor(brand);
  const starters = form.starterQuestions.map((q) => q.trim()).filter(Boolean);
  return (
    <aside aria-label="Live preview" className="space-y-3 lg:sticky lg:top-6">
      <div className="text-[11px] font-semibold tracking-wide text-gray-500 uppercase">
        Live preview
      </div>
      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div
          className="flex items-center gap-2.5 px-4 py-3"
          style={{ background: brand, color: text }}
        >
          <div className="grid size-8 place-items-center rounded-full bg-white/55 font-bold text-gray-900">
            {form.name.trim().charAt(0).toUpperCase() || "A"}
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{form.name || "Assistant"}</div>
            <div className="text-xs">AI assistant · team online</div>
          </div>
        </div>
        <div className="space-y-2.5 p-4">
          <div className="max-w-[88%] rounded-xl rounded-bl-sm bg-gray-100 px-3 py-2 text-sm">
            {form.welcomeMessage}
          </div>
          {starters.length > 0 && (
            <div className="flex flex-col items-start gap-1.5">
              {starters.map((q, i) => (
                <span key={i} className="rounded-full border border-gray-300 px-3 py-1.5 text-xs">
                  {q}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 border-t border-gray-200 p-3">
          <span className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-400">
            Type your question…
          </span>
          <span className="h-9 w-11 rounded-lg" style={{ background: brand }} aria-hidden />
        </div>
      </div>
      <div className="flex justify-end">
        <span
          className="inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold shadow-md"
          style={{ background: brand, color: text }}
        >
          <MessageCircle className="size-4" aria-hidden />
          {form.launcherLabel || "Chat with us"}
        </span>
      </div>
    </aside>
  );
}

function ContrastNote({ color }: { color: string }) {
  if (!HEX.test(color)) return null;
  const white = contrastRatio(color, LIGHT_TEXT);
  if (white >= 4.5) return null;
  return (
    <p role="status" className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
      White text on this colour is hard to read ({white.toFixed(1)} : 1).{" "}
      {readableTextColor(color) === LIGHT_TEXT
        ? "Pick a darker colour so every visitor can read the chat."
        : "The widget uses dark text instead, so every visitor can read it."}
    </p>
  );
}

function BotForm({ bot, isOwner }: { bot: BotDto; isOwner: boolean }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(bot);
  const [saved, setSaved] = useState(false);
  const models = useQuery({ queryKey: ["models"], queryFn: () => api<ModelsDto>("/models") });
  useEffect(() => {
    setForm(bot);
  }, [bot]);
  const save = useMutation({
    mutationFn: () =>
      api<BotDto>("/bot", {
        method: "PATCH",
        body: {
          name: form.name,
          welcomeMessage: form.welcomeMessage,
          tone: form.tone,
          brandColor: form.brandColor,
          language: form.language,
          model: form.model || null,
          businessHours: form.businessHours,
          dailyMessageCap: form.dailyMessageCap,
          launcherLabel: form.launcherLabel,
          starterQuestions: form.starterQuestions.map((q) => q.trim()).filter(Boolean),
          ...(isOwner ? { retentionDays: form.retentionDays } : {}),
        },
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(["bot"], updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    },
  });
  const set = <K extends keyof BotDto>(key: K, value: BotDto[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const starters = [0, 1, 2].map((i) => form.starterQuestions[i] ?? "");

  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <form
        className="space-y-4"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Card className="space-y-4">
          <h2 className="font-medium">How it looks</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Assistant name" htmlFor="name">
              <Input
                id="name"
                required
                maxLength={80}
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
              />
            </Field>
            <Field label="Bubble label" htmlFor="launcher" hint="The text on the chat button.">
              <Input
                id="launcher"
                required
                maxLength={40}
                value={form.launcherLabel}
                onChange={(e) => set("launcherLabel", e.target.value)}
              />
            </Field>
          </div>
          <Field label="Welcome message" htmlFor="welcome">
            <Textarea
              id="welcome"
              rows={2}
              maxLength={300}
              value={form.welcomeMessage}
              onChange={(e) => set("welcomeMessage", e.target.value)}
            />
          </Field>
          <Field label="Brand colour" htmlFor="color">
            <div className="flex max-w-xs gap-2">
              <input
                type="color"
                aria-label="Pick colour"
                className="h-9 w-11 cursor-pointer rounded border border-gray-300"
                value={HEX.test(form.brandColor) ? form.brandColor : "#0F766E"}
                onChange={(e) => set("brandColor", e.target.value)}
              />
              <Input
                id="color"
                value={form.brandColor}
                onChange={(e) => set("brandColor", e.target.value)}
              />
            </div>
            <ContrastNote color={form.brandColor} />
          </Field>
        </Card>
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-medium">Starter questions</h2>
            <span className="text-xs text-gray-500">Up to 3</span>
          </div>
          <p className="text-sm text-gray-600">
            Shown as buttons when a visitor opens the chat. One tap asks the question.
          </p>
          {starters.map((q, i) => (
            <Input
              key={i}
              aria-label={`Starter question ${i + 1}`}
              maxLength={80}
              placeholder={i === 0 ? "For example: What are your opening hours?" : ""}
              value={q}
              onChange={(e) => {
                const next = [...starters];
                next[i] = e.target.value;
                set("starterQuestions", next);
              }}
            />
          ))}
        </Card>
        <Card className="space-y-4">
          <h2 className="font-medium">How it answers</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Tone" htmlFor="tone" hint="For example: friendly and brief.">
              <Input id="tone" value={form.tone} onChange={(e) => set("tone", e.target.value)} />
            </Field>
            <Field
              label="Default language"
              htmlFor="language"
              hint="Visitors are answered in their own language."
            >
              <Input
                id="language"
                value={form.language}
                onChange={(e) => set("language", e.target.value)}
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field
              label="AI model"
              htmlFor="model"
              hint={`Platform default: ${models.data?.platformDefault ?? "…"}. Models without a key on the server are greyed out.`}
            >
              <Select
                id="model"
                value={form.model ?? ""}
                onChange={(e) => set("model", e.target.value || null)}
              >
                <option value="">Platform default</option>
                {models.data?.models.map((m) => (
                  <option key={m.id} value={m.id} disabled={!m.available}>
                    {m.label}
                    {m.available ? "" : " (no API key)"}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Daily answer limit"
              htmlFor="cap"
              hint="Caps AI cost; past it, visitors are asked to leave their details."
            >
              <Input
                id="cap"
                type="number"
                min={1}
                max={100000}
                value={form.dailyMessageCap}
                onChange={(e) => set("dailyMessageCap", Number(e.target.value))}
              />
            </Field>
          </div>
        </Card>
        <Card className="space-y-3">
          <h2 className="font-medium">Opening hours</h2>
          <p className="text-sm text-gray-600">
            Outside these hours, a visitor who asks for a person is told when the team will reply.
          </p>
          <HoursEditor value={form.businessHours} onChange={(v) => set("businessHours", v)} />
        </Card>
        {isOwner && (
          <Card className="space-y-3">
            <h2 className="font-medium">Privacy</h2>
            <Field
              label="Keep chats for (days)"
              htmlFor="retention"
              hint="Older chats are deleted every night."
            >
              <Input
                id="retention"
                type="number"
                min={1}
                max={3650}
                className="w-32"
                value={form.retentionDays}
                onChange={(e) => set("retentionDays", Number(e.target.value))}
              />
            </Field>
          </Card>
        )}
        <ErrorText error={save.error} />
        <div className="flex items-center gap-3">
          <Button type="submit" loading={save.isPending}>
            Save settings
          </Button>
          {saved && (
            <span role="status" className="text-sm text-green-700">
              Saved
            </span>
          )}
        </div>
      </form>
      <WidgetPreview form={form} />
    </div>
  );
}

function VisitorDeletion() {
  const [visitorId, setVisitorId] = useState("");
  const remove = useMutation({
    mutationFn: () =>
      api<{ deletedConversations: number }>(`/visitors/${encodeURIComponent(visitorId)}`, {
        method: "DELETE",
      }),
  });
  return (
    <Card className="space-y-3">
      <h2 className="font-medium">Delete a visitor's data</h2>
      <p className="text-sm text-gray-600">
        For a privacy request: deletes all chats and leads from one visitor. Find the visitor ID at
        the top of the chat in the inbox.
      </p>
      <div className="flex gap-2">
        <Input
          aria-label="Visitor ID"
          placeholder="v_…"
          value={visitorId}
          onChange={(e) => setVisitorId(e.target.value)}
        />
        <Button
          variant="danger"
          disabled={!visitorId.trim()}
          loading={remove.isPending}
          onClick={() => {
            if (confirm(`Delete every chat and lead from visitor ${visitorId}?`)) remove.mutate();
          }}
        >
          Delete
        </Button>
      </div>
      <ErrorText error={remove.error} />
      {remove.data && (
        <p className="text-sm text-green-700">Deleted {remove.data.deletedConversations} chats.</p>
      )}
    </Card>
  );
}

function DeleteBusiness({ businessId, name }: { businessId: string; name: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => unwrap(authClient.organization.delete({ organizationId: businessId })),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      navigate("/onboarding");
    },
  });
  return (
    <Card className="space-y-3 border-red-200">
      <h2 className="font-medium text-red-700">Delete this business</h2>
      <p className="text-sm text-gray-600">
        Deletes the assistant, documents, chats, leads and reports for good.
      </p>
      <Button
        variant="danger"
        loading={remove.isPending}
        onClick={() => {
          if (prompt(`Type the business name (${name}) to delete it`) === name) remove.mutate();
        }}
      >
        Delete business
      </Button>
      <ErrorText error={remove.error} />
    </Card>
  );
}

export function Settings() {
  const { data: me } = useMe();
  const bot = useQuery({ queryKey: ["bot"], queryFn: () => api<BotDto>("/bot") });
  if (bot.isLoading || !me) return <Spinner />;
  if (bot.error) return <ErrorText error={bot.error} />;
  const isOwner = me.role === "owner";
  return (
    <>
      <PageHeader
        title="Look & feel"
        description="Changes show in the preview right away. Visitors see them after you save."
      />
      <div className="space-y-4">
        <BotForm bot={bot.data!} isOwner={isOwner} />
        <div className="max-w-3xl space-y-4">
          <VisitorDeletion />
          {isOwner && !me.business?.isDemo && (
            <DeleteBusiness businessId={me.business!.id} name={me.business!.name} />
          )}
        </div>
      </div>
    </>
  );
}
