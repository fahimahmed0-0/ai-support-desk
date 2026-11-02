import type { SearchHitDto, SourceDto } from "@support-desk/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, RefreshCw, Trash2, Upload } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import {
  Badge,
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
import { formatBytes, formatRelative } from "../lib/utils.ts";

const STATUS_COLOR = {
  pending: "gray",
  processing: "blue",
  ready: "green",
  failed: "red",
} as const;

function Sources() {
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const sources = useQuery({
    queryKey: ["sources"],
    queryFn: () => api<{ items: SourceDto[] }>("/sources"),
    // Watch files being read by the worker.
    refetchInterval: (q) =>
      q.state.data?.items.some((s) => s.status === "pending" || s.status === "processing")
        ? 2000
        : false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["sources"] });
  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return api<SourceDto>("/sources", { method: "POST", body: form });
    },
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/sources/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
  });
  const retry = useMutation({
    mutationFn: (id: string) => api(`/sources/${id}/reprocess`, { method: "POST" }),
    onSuccess: refresh,
  });

  return (
    <Card>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-medium">Documents</h2>
        <input
          ref={fileInput}
          type="file"
          accept=".pdf,.docx,.txt,.md"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) upload.mutate(file);
            e.target.value = "";
          }}
        />
        <Button loading={upload.isPending} onClick={() => fileInput.current?.click()}>
          <Upload className="size-4" aria-hidden /> Upload file
        </Button>
      </div>
      <p className="mb-4 text-xs text-gray-500">
        PDF, Word (.docx), text or Markdown, up to 10 MB each and 50 MB in total.
      </p>
      <ErrorText error={upload.error ?? remove.error ?? retry.error} />
      {sources.isLoading ? (
        <Spinner />
      ) : !sources.data?.items.length ? (
        <Empty>
          No documents yet. Upload your FAQ, price list or policies, or type an answer below.
        </Empty>
      ) : (
        <ul className="divide-y divide-gray-100">
          {sources.data.items.map((s) => (
            <li key={s.id} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <FileText className="size-4 shrink-0 text-gray-400" aria-hidden />
                  <span className="truncate text-sm font-medium">{s.title}</span>
                  <Badge color={STATUS_COLOR[s.status]}>{s.status}</Badge>
                </div>
                <div className="mt-0.5 pl-6 text-xs text-gray-500">
                  {s.type === "text" ? "Typed answer" : formatBytes(s.sizeBytes)} · {s.chunkCount}{" "}
                  chunks · updated {formatRelative(s.updatedAt)}
                </div>
                {s.error && <div className="mt-1 pl-6 text-xs text-red-700">{s.error}</div>}
              </div>
              <div className="flex shrink-0 gap-1">
                {s.status === "failed" && (
                  <Button
                    variant="ghost"
                    aria-label={`Retry ${s.title}`}
                    onClick={() => retry.mutate(s.id)}
                  >
                    <RefreshCw className="size-4" aria-hidden />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  aria-label={`Delete ${s.title}`}
                  onClick={() => {
                    if (confirm(`Delete "${s.title}"? The assistant will stop using it.`))
                      remove.mutate(s.id);
                  }}
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function AddAnswer() {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const add = useMutation({
    mutationFn: () => api<SourceDto>("/sources", { method: "POST", body: { title, content } }),
    onSuccess: async () => {
      setTitle("");
      setContent("");
      await queryClient.invalidateQueries({ queryKey: ["sources"] });
    },
  });
  return (
    <Card>
      <h2 className="mb-3 font-medium">Type an FAQ answer</h2>
      <form
        className="space-y-3"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Field
          label="Question or topic"
          htmlFor="faq-title"
          hint="Saving the same title again replaces the answer."
        >
          <Input
            id="faq-title"
            required
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field label="Answer" htmlFor="faq-content">
          <Textarea
            id="faq-content"
            required
            rows={4}
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />
        </Field>
        <ErrorText error={add.error} />
        <Button type="submit" loading={add.isPending}>
          Save answer
        </Button>
      </form>
    </Card>
  );
}

function SearchTest() {
  const [question, setQuestion] = useState("");
  const search = useMutation({
    mutationFn: () =>
      api<{ hits: SearchHitDto[] }>("/search-test", { method: "POST", body: { question } }),
  });
  return (
    <Card>
      <h2 className="font-medium">Search test</h2>
      <p className="mb-3 mt-1 text-sm text-gray-600">
        See which parts of your documents a question finds, before the assistant answers from them.
      </p>
      <form
        className="flex gap-2"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          search.mutate();
        }}
      >
        <Input
          aria-label="Question"
          placeholder="e.g. Do you deliver on Sundays?"
          required
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <Button type="submit" loading={search.isPending}>
          Search
        </Button>
      </form>
      <ErrorText error={search.error} />
      {search.data && (
        <ol className="mt-4 space-y-3">
          {search.data.hits.length === 0 && (
            <Empty>Nothing found. The assistant would say it is not sure.</Empty>
          )}
          {search.data.hits.map((hit, i) => (
            <li key={hit.chunkId} className="rounded-md border border-gray-200 p-3">
              <div className="mb-1 flex items-center justify-between text-xs text-gray-500">
                <span>
                  #{i + 1} · {hit.title}
                </span>
                <span>similarity {hit.similarity.toFixed(2)}</span>
              </div>
              <p className="line-clamp-4 whitespace-pre-wrap text-sm">{hit.content}</p>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

export function Knowledge() {
  return (
    <>
      <PageHeader
        title="What your bot knows"
        description="Upload documents or type questions and answers. The bot answers only from what is here."
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <Sources />
          <AddAnswer />
        </div>
        <SearchTest />
      </div>
    </>
  );
}
