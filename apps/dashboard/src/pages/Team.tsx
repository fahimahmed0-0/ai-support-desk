import { useMutation, useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import {
  Badge,
  Button,
  Card,
  ErrorText,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
} from "../components/ui.tsx";
import { authClient, unwrap } from "../lib/auth.ts";
import { can, MANAGERS, useMe } from "../lib/me.ts";

interface FullOrganization {
  members: Array<{ id: string; role: string; user: { name: string; email: string } }>;
  invitations: Array<{
    id: string;
    email: string;
    role: string;
    status: string;
    expiresAt: string | Date;
  }>;
}

export function Team() {
  const { data: me } = useMe();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("agent");
  const org = useQuery({
    queryKey: ["team", me?.business?.id],
    queryFn: () =>
      unwrap(authClient.organization.getFullOrganization()) as Promise<FullOrganization>,
  });
  const invite = useMutation({
    mutationFn: () =>
      unwrap(authClient.organization.inviteMember({ email, role: role as "admin" })),
    onSuccess: async () => {
      setEmail("");
      await org.refetch();
    },
  });
  const remove = useMutation({
    mutationFn: (memberIdOrEmail: string) =>
      unwrap(authClient.organization.removeMember({ memberIdOrEmail })),
    onSuccess: () => org.refetch(),
  });
  const cancel = useMutation({
    mutationFn: (invitationId: string) =>
      unwrap(authClient.organization.cancelInvitation({ invitationId })),
    onSuccess: () => org.refetch(),
  });
  const manager = can(me?.role, MANAGERS);

  return (
    <>
      <PageHeader
        title="Team"
        description="Owners manage everything; admins manage the assistant; agents answer chats and leads."
      />
      <div className="max-w-3xl space-y-4">
        {manager && (
          <Card>
            <h2 className="mb-3 font-medium">Invite a team member</h2>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                invite.mutate();
              }}
            >
              <div className="min-w-64 flex-1">
                <Field label="Email" htmlFor="invite-email">
                  <Input
                    id="invite-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </Field>
              </div>
              <Field label="Role" htmlFor="invite-role">
                <Select id="invite-role" value={role} onChange={(e) => setRole(e.target.value)}>
                  <option value="agent">Agent</option>
                  <option value="admin">Admin</option>
                </Select>
              </Field>
              <Button type="submit" loading={invite.isPending}>
                Send invite
              </Button>
            </form>
            <ErrorText error={invite.error} />
          </Card>
        )}
        <Card>
          <h2 className="mb-3 font-medium">Members</h2>
          {org.isLoading ? (
            <Spinner />
          ) : (
            <ul className="divide-y divide-gray-100">
              {org.data?.members.map((m) => (
                <li key={m.id} className="flex items-center justify-between py-2.5 text-sm">
                  <div>
                    <div className="font-medium">{m.user.name}</div>
                    <div className="text-xs text-gray-500">{m.user.email}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge>{m.role}</Badge>
                    {manager && m.role !== "owner" && m.user.email !== me?.user.email && (
                      <Button
                        variant="ghost"
                        onClick={() => confirm(`Remove ${m.user.name}?`) && remove.mutate(m.id)}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <ErrorText error={org.error ?? remove.error} />
        </Card>
        {manager && !!org.data?.invitations.filter((i) => i.status === "pending").length && (
          <Card>
            <h2 className="mb-3 font-medium">Pending invitations</h2>
            <ul className="divide-y divide-gray-100">
              {org.data.invitations
                .filter((i) => i.status === "pending")
                .map((i) => (
                  <li key={i.id} className="flex items-center justify-between py-2.5 text-sm">
                    <span>
                      {i.email} <Badge>{i.role}</Badge>
                    </span>
                    <Button variant="ghost" onClick={() => cancel.mutate(i.id)}>
                      Cancel
                    </Button>
                  </li>
                ))}
            </ul>
            <ErrorText error={cancel.error} />
          </Card>
        )}
      </div>
    </>
  );
}
