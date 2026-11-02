import type { QuestionGroupDto, SummaryReportDto } from "@support-desk/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import {
  Button,
  Card,
  Empty,
  ErrorText,
  Field,
  Input,
  PageHeader,
  Spinner,
  Textarea,
} from "../components/ui.tsx";
import { api } from "../lib/api.ts";

function daysAgo(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

function Stat({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <Card className="p-4">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-gray-500">{hint}</div>}
    </Card>
  );
}

function AddAnswerForm({ group, onDone }: { group: QuestionGroupDto; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(group.example);
  const [content, setContent] = useState("");
  const save = useMutation({
    mutationFn: () => api("/sources", { method: "POST", body: { title, content } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["sources"] });
      onDone();
    },
  });
  return (
    <form
      className="mt-3 space-y-2 rounded-md bg-gray-50 p-3"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Field label="Question" htmlFor={`q-${group.example}`}>
        <Input
          id={`q-${group.example}`}
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <Field
        label="Answer"
        htmlFor={`a-${group.example}`}
        hint="Saved as a typed answer; the assistant can use it right away."
      >
        <Textarea
          id={`a-${group.example}`}
          required
          rows={3}
          value={content}
          onChange={(e) => setContent(e.target.value)}
        />
      </Field>
      <ErrorText error={save.error} />
      <div className="flex gap-2">
        <Button type="submit" loading={save.isPending}>
          Save answer
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function Reports() {
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(daysAgo(0));
  const [answering, setAnswering] = useState<string | null>(null);
  const [answered, setAnswered] = useState<Set<string>>(new Set());
  const range = `from=${from}&to=${to}`;
  const summary = useQuery({
    queryKey: ["summary", range],
    queryFn: () => api<SummaryReportDto>(`/reports/summary?${range}`),
  });
  const gaps = useQuery({
    queryKey: ["gaps", range],
    queryFn: () => api<{ groups: QuestionGroupDto[] }>(`/reports/gaps?${range}`),
  });
  const s = summary.data;
  const pct = (n: number) => (s && s.questions ? `${Math.round((n / s.questions) * 100)}%` : "–");

  return (
    <>
      <PageHeader
        title="Reports"
        actions={
          <div className="flex items-end gap-2">
            <Field label="From" htmlFor="from">
              <Input
                id="from"
                type="date"
                value={from}
                max={to}
                onChange={(e) => setFrom(e.target.value)}
              />
            </Field>
            <Field label="To" htmlFor="to">
              <Input
                id="to"
                type="date"
                value={to}
                min={from}
                onChange={(e) => setTo(e.target.value)}
              />
            </Field>
          </div>
        }
      />
      <ErrorText error={summary.error ?? gaps.error} />
      {summary.isLoading || !s ? (
        <Spinner />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Chats" value={s.conversations} />
            <Stat label="Questions" value={s.questions} />
            <Stat
              label="Answered from documents"
              value={pct(s.answered)}
              hint={`${s.answered} questions`}
            />
            <Stat label="Leads" value={s.leads} />
            <Stat label="Not found" value={s.notFound} />
            <Stat label="Handed to a person" value={s.handedOff} />
            <Stat label="Thumbs up" value={s.ratingsUp} />
            <Stat label="Thumbs down" value={s.ratingsDown} />
          </div>
          <Card className="mt-4">
            <h2 className="mb-3 font-medium">Top questions</h2>
            {s.topQuestions.length === 0 ? (
              <Empty>No questions in this period.</Empty>
            ) : (
              <ol className="space-y-1 text-sm">
                {s.topQuestions.map((g) => (
                  <li key={g.example} className="flex justify-between gap-4">
                    <span>{g.example}</span>
                    <span className="text-gray-500">{g.count}×</span>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </>
      )}
      <Card className="mt-4">
        <h2 className="font-medium">Questions the assistant could not answer</h2>
        <p className="mb-3 mt-1 text-sm text-gray-600">
          Similar questions are grouped. Add an answer and the assistant uses it from then on.
        </p>
        {gaps.isLoading ? (
          <Spinner />
        ) : !gaps.data?.groups.length ? (
          <Empty>Nothing unanswered in this period.</Empty>
        ) : (
          <ul className="divide-y divide-gray-100">
            {gaps.data.groups.map((g) => (
              <li key={g.example} className="py-3">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium">{g.example}</div>
                    {g.examples.length > 1 && (
                      <div className="mt-0.5 text-xs text-gray-500">
                        Also asked as: {g.examples.slice(1).join(" · ")}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <span className="text-sm text-gray-500">{g.count}×</span>
                    {answered.has(g.example) ? (
                      <span className="text-sm text-green-700">Answer added</span>
                    ) : (
                      <Button variant="secondary" onClick={() => setAnswering(g.example)}>
                        Add answer
                      </Button>
                    )}
                  </div>
                </div>
                {answering === g.example && (
                  <AddAnswerForm
                    group={g}
                    onDone={() => {
                      setAnswered((set) => new Set(set).add(g.example));
                      setAnswering(null);
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
