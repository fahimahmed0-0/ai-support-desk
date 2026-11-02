import type {
  ConversationSummaryDto,
  LeadDto,
  MeDto,
  MemberRole,
  Paged,
} from "@support-desk/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  BookOpen,
  Code2,
  Gauge,
  Inbox,
  LayoutDashboard,
  LogOut,
  type LucideIcon,
  MessageSquareText,
  Settings,
  UserRound,
  Users,
} from "lucide-react";
import { Suspense } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { api } from "../lib/api.ts";
import { authClient } from "../lib/auth.ts";
import { can, MANAGERS } from "../lib/me.ts";
import { cn } from "../lib/utils.ts";
import { Select, Spinner } from "./ui.tsx";

const STAFF: MemberRole[] = ["owner", "admin", "agent"];

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  roles: MemberRole[];
  count?: "waiting" | "newLeads";
}

const NAV: Array<{ heading?: string; items: NavItem[] }> = [
  { items: [{ to: "/overview", label: "Home", icon: LayoutDashboard, roles: STAFF }] },
  {
    heading: "Your customers",
    items: [
      { to: "/inbox", label: "Chats", icon: Inbox, roles: STAFF, count: "waiting" },
      { to: "/leads", label: "Contact requests", icon: UserRound, roles: STAFF, count: "newLeads" },
    ],
  },
  {
    heading: "Set up your bot",
    items: [
      { to: "/knowledge", label: "What your bot knows", icon: BookOpen, roles: MANAGERS },
      { to: "/test-chat", label: "Try your bot", icon: MessageSquareText, roles: MANAGERS },
      { to: "/settings", label: "Look & feel", icon: Settings, roles: MANAGERS },
      { to: "/install", label: "Add to your website", icon: Code2, roles: MANAGERS },
    ],
  },
  {
    heading: "More",
    items: [
      { to: "/reports", label: "Reports", icon: BarChart3, roles: MANAGERS },
      { to: "/usage", label: "Usage & cost", icon: Gauge, roles: ["owner"] },
      { to: "/team", label: "Team", icon: Users, roles: STAFF },
    ],
  },
];

/** Chats waiting for a person and leads not yet contacted, for the sidebar badges. */
function useCounts() {
  const waiting = useQuery({
    queryKey: ["conversations", "waiting_human", "count"],
    queryFn: () =>
      api<Paged<ConversationSummaryDto>>("/conversations?status=waiting_human&limit=50"),
    refetchInterval: 15_000,
  });
  const newLeads = useQuery({
    queryKey: ["leads", "new", "count"],
    queryFn: () => api<Paged<LeadDto>>("/leads?status=new&limit=50"),
    refetchInterval: 30_000,
  });
  const count = (page: Paged<unknown> | undefined) =>
    page ? `${page.items.length}${page.nextCursor ? "+" : ""}` : null;
  return { waiting: count(waiting.data), newLeads: count(newLeads.data) };
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("") || "?";

export function Layout({ me }: { me: MeDto }) {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const counts = useCounts();
  // The inbox uses the full height and width for its three panes.
  const fullBleed = location.pathname.startsWith("/inbox");

  async function switchBusiness(organizationId: string) {
    await authClient.organization.setActive({ organizationId });
    await queryClient.invalidateQueries();
    navigate("/overview");
  }

  async function logOut() {
    await authClient.signOut();
    queryClient.clear();
    navigate("/login");
  }

  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r border-gray-200 bg-white">
        <div className="flex items-center gap-2.5 px-4 pt-4 pb-3">
          <div
            className="grid size-8 place-items-center rounded-lg bg-teal-700 text-xs font-bold text-white"
            aria-hidden
          >
            SD
          </div>
          <div className="text-sm font-semibold">Support Desk</div>
        </div>
        <div className="px-3 pb-2">
          {me.businesses.length > 1 ? (
            <Select
              aria-label="Business"
              value={me.business?.id}
              onChange={(e) => void switchBusiness(e.target.value)}
            >
              {me.businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          ) : (
            <div className="rounded-md border border-gray-200 px-3 py-2">
              <div className="text-[11px] text-gray-500">Business</div>
              <div className="truncate text-sm font-medium">{me.business?.name}</div>
            </div>
          )}
        </div>
        <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 pb-2">
          {NAV.map((group, i) => {
            const items = group.items.filter((item) => can(me.role, item.roles));
            if (!items.length) return null;
            return (
              <div key={group.heading ?? i} className="mt-2">
                {group.heading && (
                  <div className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-gray-500 uppercase">
                    {group.heading}
                  </div>
                )}
                {items.map(({ to, label, icon: Icon, count }) => {
                  const value = count ? counts[count] : null;
                  const show = value !== null && value !== "0";
                  return (
                    <NavLink
                      key={to}
                      to={to}
                      className={({ isActive }) =>
                        cn(
                          "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm",
                          isActive
                            ? "bg-teal-50 font-medium text-teal-900"
                            : "text-gray-700 hover:bg-gray-50",
                        )
                      }
                    >
                      <Icon className="size-4" aria-hidden />
                      <span className="flex-1">{label}</span>
                      {show && (
                        <span
                          className={cn(
                            "rounded-full px-1.5 py-0.5 text-[11px] font-semibold",
                            count === "waiting"
                              ? "bg-amber-100 text-amber-900"
                              : "bg-green-100 text-green-900",
                          )}
                        >
                          {value}
                          <span className="sr-only">
                            {count === "waiting" ? " waiting" : " new"}
                          </span>
                        </span>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            );
          })}
        </nav>
        <div className="flex items-center gap-2.5 border-t border-gray-200 p-3">
          <div
            className="grid size-8 shrink-0 place-items-center rounded-full bg-gray-100 text-xs font-semibold text-gray-700"
            aria-hidden
          >
            {initials(me.user.name)}
          </div>
          <div className="min-w-0 flex-1 text-sm">
            <div className="truncate font-medium">{me.user.name}</div>
            <div className="truncate text-xs text-gray-500 capitalize">{me.role}</div>
          </div>
          <button
            className="rounded-md p-1.5 text-gray-600 hover:bg-gray-100 hover:text-gray-900"
            aria-label="Log out"
            title="Log out"
            onClick={() => void logOut()}
          >
            <LogOut className="size-4" aria-hidden />
          </button>
        </div>
      </aside>
      <main
        className={cn(
          "flex min-w-0 flex-1 flex-col",
          fullBleed ? "overflow-hidden" : "overflow-y-auto",
        )}
      >
        {me.business?.isDemo && (
          <div className="shrink-0 bg-amber-50 px-6 py-2 text-center text-xs text-amber-800">
            Demo business: changes are reset every night. All businesses and documents here are
            fictional.
          </div>
        )}
        <div className={fullBleed ? "min-h-0 flex-1" : "mx-auto w-full max-w-6xl p-6"}>
          <Suspense fallback={<Spinner />}>
            <Outlet />
          </Suspense>
        </div>
      </main>
    </div>
  );
}
