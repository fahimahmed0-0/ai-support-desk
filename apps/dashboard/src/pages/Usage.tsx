import type { UsageDto } from "@support-desk/shared";
import { useQuery } from "@tanstack/react-query";
import { Card, Empty, ErrorText, PageHeader, Spinner } from "../components/ui.tsx";
import { api } from "../lib/api.ts";

const usd = (n: number) => `$${n.toFixed(n < 1 ? 4 : 2)}`;

export function Usage() {
  const usage = useQuery({ queryKey: ["usage"], queryFn: () => api<UsageDto>("/usage") });
  if (usage.isLoading) return <Spinner />;
  if (usage.error) return <ErrorText error={usage.error} />;
  const u = usage.data!;
  const share = Math.min(100, Math.round((u.today.messages / u.dailyCap) * 100));

  return (
    <>
      <PageHeader
        title="Usage & cost"
        description="AI answers and their estimated cost at the model's paid price. Free-tier use costs nothing."
      />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card>
          <div className="text-xs text-gray-500">Answers today</div>
          <div className="mt-1 text-2xl font-semibold">
            {u.today.messages}{" "}
            <span className="text-base font-normal text-gray-500">of {u.dailyCap}</span>
          </div>
          <div className="mt-3 h-2 rounded-full bg-gray-100">
            <div
              className={`h-2 rounded-full ${share >= 80 ? "bg-amber-500" : "bg-gray-900"}`}
              style={{ width: `${share}%` }}
            />
          </div>
        </Card>
        <Card>
          <div className="text-xs text-gray-500">Answers, last 30 days</div>
          <div className="mt-1 text-2xl font-semibold">{u.totals.messages}</div>
        </Card>
        <Card>
          <div className="text-xs text-gray-500">Estimated cost, last 30 days</div>
          <div className="mt-1 text-2xl font-semibold">{usd(u.totals.estimatedCostUsd)}</div>
        </Card>
      </div>
      <Card className="mt-4">
        <h2 className="mb-3 font-medium">By day</h2>
        {u.days.length === 0 ? (
          <Empty>No AI answers yet.</Empty>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-gray-500">
              <tr>
                <th className="py-2">Date (UTC)</th>
                <th className="py-2 text-right">Answers</th>
                <th className="py-2 text-right">Input tokens</th>
                <th className="py-2 text-right">Output tokens</th>
                <th className="py-2 text-right">Est. cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {u.days.map((d) => (
                <tr key={d.date}>
                  <td className="py-2">{d.date}</td>
                  <td className="py-2 text-right">{d.messages}</td>
                  <td className="py-2 text-right">{d.inputTokens.toLocaleString()}</td>
                  <td className="py-2 text-right">{d.outputTokens.toLocaleString()}</td>
                  <td className="py-2 text-right">{usd(d.estimatedCostUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
