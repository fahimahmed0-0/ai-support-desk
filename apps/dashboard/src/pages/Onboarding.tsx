import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { Button, Card, ErrorText, Field, Input, Spinner } from "../components/ui.tsx";
import { authClient, unwrap } from "../lib/auth.ts";
import { useMe } from "../lib/me.ts";
import { slugify } from "../lib/utils.ts";

export function Onboarding() {
  const { data: me, isLoading } = useMe();
  const [name, setName] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  if (isLoading) return <Spinner />;
  if (!me) return <Navigate to="/login" replace />;
  // Right after creating the business, the next step is adding its documents.
  if (me.business) return <Navigate to="/knowledge" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await unwrap(authClient.organization.create({ name, slug: slugify(name) }));
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      navigate("/knowledge");
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <h1 className="text-lg font-semibold">Set up your business</h1>
        <p className="mt-1 text-sm text-gray-600">
          Your assistant is created with it. Next you'll add the documents it answers from.
        </p>
        <form className="mt-5 space-y-4" onSubmit={(e) => void submit(e)}>
          <Field label="Business name" htmlFor="business">
            <Input
              id="business"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <ErrorText error={error} />
          <Button type="submit" className="w-full" loading={loading}>
            Create business
          </Button>
        </form>
      </Card>
    </div>
  );
}
