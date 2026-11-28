import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ComponentType, lazy, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { Layout } from "./components/Layout.tsx";
import { Spinner } from "./components/ui.tsx";
import "./index.css";
import { useMe } from "./lib/me.ts";
import { ForgotPassword, Login, ResetPassword, Signup } from "./pages/Auth.tsx";

// Pages load on demand so visitors on /login do not download the dashboard bundle up front.
const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) =>
  lazy(() => load().then((m) => ({ default: m[name] })));
const AcceptInvitation = page(() => import("./pages/AcceptInvitation.tsx"), "AcceptInvitation");
const Inbox = page(() => import("./pages/Inbox.tsx"), "Inbox");
const Install = page(() => import("./pages/Install.tsx"), "Install");
const Knowledge = page(() => import("./pages/Knowledge.tsx"), "Knowledge");
const Leads = page(() => import("./pages/Leads.tsx"), "Leads");
const Onboarding = page(() => import("./pages/Onboarding.tsx"), "Onboarding");
const Overview = page(() => import("./pages/Overview.tsx"), "Overview");
const Reports = page(() => import("./pages/Reports.tsx"), "Reports");
const Settings = page(() => import("./pages/Settings.tsx"), "Settings");
const Team = page(() => import("./pages/Team.tsx"), "Team");
const TestChat = page(() => import("./pages/TestChat.tsx"), "TestChat");
const Usage = page(() => import("./pages/Usage.tsx"), "Usage");

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true } },
});

/** Logged in and with a business, or sent to login / onboarding. */
function RequireBusiness() {
  const { data: me, isLoading } = useMe();
  const location = useLocation();
  if (isLoading) return <Spinner />;
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  if (!me.business) return <Navigate to="/onboarding" replace />;
  return <Layout me={me} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/accept-invitation/:id" element={<AcceptInvitation />} />
          <Route path="/onboarding" element={<Onboarding />} />
          <Route element={<RequireBusiness />}>
            <Route index element={<Navigate to="/overview" replace />} />
            <Route path="/overview" element={<Overview />} />
            <Route path="/inbox" element={<Inbox />} />
            <Route path="/inbox/:id" element={<Inbox />} />
            <Route path="/leads" element={<Leads />} />
            <Route path="/knowledge" element={<Knowledge />} />
            <Route path="/test-chat" element={<TestChat />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/install" element={<Install />} />
            <Route path="/team" element={<Team />} />
            <Route path="/usage" element={<Usage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
