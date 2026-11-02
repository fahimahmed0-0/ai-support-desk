import { LEAD_STATUSES, type LeadDto, type LeadStatus, type Paged } from "@support-desk/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Button, Empty, ErrorText, PageHeader, Select, Spinner } from "../components/ui.tsx";
import { api, API_URL } from "../lib/api.ts";
import { can, MANAGERS, useMe } from "../lib/me.ts";
import { formatDateTime } from "../lib/utils.ts";

export function Leads() {
  const { data: me } = useMe();
  const [status, setStatus] = useState<LeadStatus | "">("");
  const queryClient = useQueryClient();
  const leads = useQuery({
    queryKey: ["leads", status],
    queryFn: () => api<Paged<LeadDto>>(`/leads?limit=100${status ? `&status=${status}` : ""}`),
  });
  const update = useMutation({
    mutationFn: ({ id, status }: { id: string; status: LeadStatus }) =>
      api(`/leads/${id}`, { method: "PATCH", body: { status } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["leads"] }),
  });

  return (
    <>
      <PageHeader
        title="Contact requests"
        description="People who asked to be called or emailed back. You also get an email for each one."
        actions={
          can(me?.role, MANAGERS) && (
            <a href={`${API_URL}/api/v1/leads/export.csv`}>
              <Button variant="secondary">
                <Download className="size-4" aria-hidden /> Export CSV
              </Button>
            </a>
          )
        }
      />
      <div className="mb-4 w-48">
        <Select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => setStatus(e.target.value as LeadStatus | "")}
        >
          <option value="">All leads</option>
          {LEAD_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
      </div>
      <ErrorText error={leads.error ?? update.error} />
      {leads.isLoading ? (
        <Spinner />
      ) : !leads.data?.items.length ? (
        <Empty>No leads yet. When a visitor asks to be contacted, they appear here.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-gray-200 bg-gray-50 text-xs uppercase text-gray-500">
              <tr>
                <th className="px-4 py-2">Received</th>
                <th className="px-4 py-2">Name</th>
                <th className="px-4 py-2">Contact</th>
                <th className="px-4 py-2">Best time</th>
                <th className="px-4 py-2">Note</th>
                <th className="px-4 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {leads.data.items.map((lead) => (
                <tr key={lead.id} className="align-top">
                  <td className="whitespace-nowrap px-4 py-3 text-gray-600">
                    {formatDateTime(lead.createdAt)}
                  </td>
                  <td className="px-4 py-3 font-medium">
                    {lead.conversationId ? (
                      <Link className="underline" to={`/inbox/${lead.conversationId}`}>
                        {lead.name}
                      </Link>
                    ) : (
                      lead.name
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {lead.phone && <div>{lead.phone}</div>}
                    {lead.email && <div>{lead.email}</div>}
                  </td>
                  <td className="px-4 py-3">{lead.preferredTime}</td>
                  <td className="max-w-xs px-4 py-3 text-gray-600">{lead.note}</td>
                  <td className="px-4 py-3">
                    <Select
                      aria-label={`Status for ${lead.name}`}
                      value={lead.status}
                      onChange={(e) =>
                        update.mutate({ id: lead.id, status: e.target.value as LeadStatus })
                      }
                    >
                      {LEAD_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </Select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
