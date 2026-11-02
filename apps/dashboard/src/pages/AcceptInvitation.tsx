import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button, Card, ErrorText, Spinner } from "../components/ui.tsx";
import { authClient, unwrap } from "../lib/auth.ts";
import { useMe } from "../lib/me.ts";

export function AcceptInvitation() {
  const { id = "" } = useParams();
  const { data: me, isLoading } = useMe();
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const next = encodeURIComponent(`/accept-invitation/${id}`);

  async function accept() {
    setLoading(true);
    setError(null);
    try {
      const result = await unwrap(authClient.organization.acceptInvitation({ invitationId: id }));
      const orgId = (result as { member?: { organizationId?: string } } | null)?.member
        ?.organizationId;
      if (orgId) await authClient.organization.setActive({ organizationId: orgId });
      await queryClient.invalidateQueries();
      navigate("/overview");
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  if (isLoading) return <Spinner />;
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <h1 className="text-lg font-semibold">Join your team</h1>
        {me ? (
          <>
            <p className="mt-2 text-sm text-gray-600">
              You're logged in as {me.user.email}. Accept the invitation to join the business's
              support team.
            </p>
            <div className="mt-4 space-y-3">
              <ErrorText error={error} />
              <Button className="w-full" loading={loading} onClick={() => void accept()}>
                Accept invitation
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-2 text-sm text-gray-600">
              Create an account with the email address the invitation was sent to, or log in, then
              come back here.
            </p>
            <div className="mt-4 flex gap-2">
              <Link className="flex-1" to={`/signup?next=${next}`}>
                <Button className="w-full">Create account</Button>
              </Link>
              <Link className="flex-1" to={`/login?next=${next}`}>
                <Button variant="secondary" className="w-full">
                  Log in
                </Button>
              </Link>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
