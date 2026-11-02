import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Button, Card, ErrorText, Field, Input } from "../components/ui.tsx";
import { authClient, unwrap } from "../lib/auth.ts";

const DEMO_EMAIL = import.meta.env.VITE_DEMO_EMAIL as string | undefined;
const DEMO_PASSWORD = import.meta.env.VITE_DEMO_PASSWORD as string | undefined;

function AuthCard({
  title,
  children,
  footer,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div
            className="mx-auto mb-3 grid size-10 place-items-center rounded-xl bg-teal-700 text-sm font-bold text-white"
            aria-hidden
          >
            SD
          </div>
          <div className="text-lg font-semibold">Support Desk</div>
          <p className="mt-1 text-sm text-gray-600">
            A chat bot for your website that answers customers for you
          </p>
          <h1 className="mt-4 text-base font-semibold">{title}</h1>
        </div>
        <Card>{children}</Card>
        {footer && <div className="mt-4 text-center text-sm text-gray-600">{footer}</div>}
      </div>
    </div>
  );
}

function useAfterLogin() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: ["me"] });
    navigate(params.get("next") ?? "/", { replace: true });
  };
}

export function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [params] = useSearchParams();
  const done = useAfterLogin();

  async function signIn(e: FormEvent, credentials = { email, password }) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await unwrap(authClient.signIn.email(credentials));
      await done();
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthCard
      title="Log in"
      footer={
        <>
          New here?{" "}
          <Link className="font-medium text-gray-900 underline" to={`/signup?${params}`}>
            Create an account
          </Link>
        </>
      }
    >
      {DEMO_EMAIL && DEMO_PASSWORD && (
        <div className="mb-5 space-y-2 border-b border-gray-200 pb-5">
          <Button
            type="button"
            className="w-full"
            loading={loading}
            onClick={(e) => void signIn(e, { email: DEMO_EMAIL, password: DEMO_PASSWORD })}
          >
            Try the demo, no sign-up needed
          </Button>
          <p className="text-center text-xs text-gray-600">
            Look around three sample businesses: a bakery, a dentist and a plumber.
          </p>
        </div>
      )}
      <form className="space-y-4" onSubmit={(e) => void signIn(e)}>
        <Field label="Email" htmlFor="email">
          <Input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="Password" htmlFor="password">
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <ErrorText error={error} />
        <Button
          type="submit"
          variant={DEMO_EMAIL ? "secondary" : "primary"}
          className="w-full"
          loading={loading}
        >
          Log in
        </Button>
        <div className="text-center text-sm">
          <Link className="text-gray-600 underline" to="/forgot-password">
            Forgot your password?
          </Link>
        </div>
      </form>
    </AuthCard>
  );
}

export function Signup() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [params] = useSearchParams();
  const done = useAfterLogin();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await unwrap(authClient.signUp.email({ name, email, password }));
      await done();
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthCard
      title="Create your account"
      footer={
        <>
          Already have an account?{" "}
          <Link className="font-medium text-gray-900 underline" to={`/login?${params}`}>
            Log in
          </Link>
        </>
      }
    >
      <form className="space-y-4" onSubmit={(e) => void submit(e)}>
        <Field label="Your name" htmlFor="name">
          <Input
            id="name"
            autoComplete="name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Email" htmlFor="email">
          <Input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="Password" htmlFor="password" hint="At least 10 characters.">
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            minLength={10}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <ErrorText error={error} />
        <Button type="submit" className="w-full" loading={loading}>
          Create account
        </Button>
      </form>
    </AuthCard>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await unwrap(
        authClient.requestPasswordReset({
          email,
          redirectTo: `${window.location.origin}/reset-password`,
        }),
      );
      setSent(true);
    } catch (err) {
      setError(err);
    }
  }

  return (
    <AuthCard
      title="Reset your password"
      footer={
        <Link className="underline" to="/login">
          Back to log in
        </Link>
      }
    >
      {sent ? (
        <p className="text-sm text-gray-700">
          If an account uses {email}, we've emailed it a link to choose a new password.
        </p>
      ) : (
        <form className="space-y-4" onSubmit={(e) => void submit(e)}>
          <Field label="Email" htmlFor="email">
            <Input
              id="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <ErrorText error={error} />
          <Button type="submit" className="w-full">
            Email me a link
          </Button>
        </form>
      )}
    </AuthCard>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const token = params.get("token");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await unwrap(authClient.resetPassword({ newPassword: password, token: token ?? "" }));
      navigate("/login");
    } catch (err) {
      setError(err);
    }
  }

  return (
    <AuthCard title="Choose a new password">
      {!token ? (
        <p className="text-sm text-gray-700">
          This link is not valid. Ask for a new one from the log-in page.
        </p>
      ) : (
        <form className="space-y-4" onSubmit={(e) => void submit(e)}>
          <Field label="New password" htmlFor="password" hint="At least 10 characters.">
            <Input
              id="password"
              type="password"
              minLength={10}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <ErrorText error={error} />
          <Button type="submit" className="w-full">
            Save password
          </Button>
        </form>
      )}
    </AuthCard>
  );
}
