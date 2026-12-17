"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  BookOpen,
  Boxes,
  Briefcase,
  Building2,
  CalendarCheck,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  HandCoins,
  Landmark,
  LayoutDashboard,
  ListTree,
  LogOut,
  Menu,
  Receipt,
  RefreshCw,
  Settings,
  Target,
  UserRound,
  Users,
  Wallet,
  CalendarClock,
  Clock,
  Network,
  CalendarOff,
  IdCard,
  Banknote,
  UsersRound,
  Ticket,
} from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type NavItem = { href: string; label: string; icon: React.ComponentType<{ className?: string }>; exact?: boolean; /** Access-control area; shown only if the user can view it. */ area?: string };
type NavGroup = { section: string; items: NavItem[] };

/** What the signed-in user may see in the menu. */
export interface NavAccess {
  /** Self-service (EMPLOYEE) users only see their workspace. */
  selfOnly: boolean;
  /** Areas the user can view (see lib/permissions). */
  areas: string[];
  /** Linked to an employee record: show "My workspace". */
  me: boolean;
}

const ME: NavGroup = { section: "", items: [{ href: "/me", label: "My workspace", icon: IdCard }] };
/** Project tickets: every user; what they see depends on the projects they are a member of. */
const TICKETS: NavItem = { href: "/tickets", label: "My tickets", icon: Ticket };

const HRMS: NavGroup = {
  section: "HRMS",
  items: [
    { href: "/hr", label: "HR overview", icon: UsersRound, exact: true, area: "hr.employees" },
    { href: "/hr/employees", label: "Employees", icon: UserRound, area: "hr.employees" },
    { href: "/hr/departments", label: "Departments", icon: Network, area: "hr.departments" },
    { href: "/hr/attendance", label: "Attendance", icon: Clock, area: "hr.attendance" },
    { href: "/hr/leave", label: "Leave & holidays", icon: CalendarOff, area: "hr.leave" },
    { href: "/hr/payroll", label: "Payroll", icon: Banknote, area: "hr.payroll" },
  ],
};

const NAV: NavGroup[] = [
  { section: "", items: [{ href: "/", label: "Dashboard", icon: LayoutDashboard }] },
  {
    section: "CRM",
    items: [
      { href: "/crm/contacts", label: "Contacts & companies", icon: Users, area: "crm.contacts" },
      { href: "/crm/leads", label: "Leads", icon: Target, area: "crm.leads" },
      { href: "/crm/deals", label: "Deals pipeline", icon: FolderKanban, area: "crm.deals" },
      { href: "/crm/tasks", label: "Tasks & follow-ups", icon: CalendarCheck, area: "crm.tasks" },
    ],
  },
  {
    section: "Accounting",
    items: [
      { href: "/accounting/invoices?kind=SALES", label: "Sales invoices", icon: FileText, area: "acc.sales" },
      { href: "/accounting/invoices?kind=PURCHASE", label: "Purchase bills", icon: Receipt, area: "acc.purchase" },
      { href: "/accounting/payments", label: "Receipts & payments", icon: HandCoins, area: "acc.payments" },
      { href: "/accounting/expenses", label: "Expenses", icon: Wallet, area: "acc.expenses" },
      { href: "/accounting/bank", label: "Bank reconciliation", icon: Landmark, area: "acc.bank" },
      { href: "/accounting/journal", label: "Journal", icon: BookOpen, area: "acc.journal" },
      { href: "/accounting/accounts", label: "Chart of accounts", icon: ListTree, area: "acc.accounts" },
      { href: "/reports", label: "Reports", icon: FileSpreadsheet, area: "acc.reports" },
    ],
  },
  {
    section: "ERP",
    items: [
      { href: "/erp/items", label: "Items & inventory", icon: Boxes, area: "erp.items" },
      { href: "/erp/assets", label: "Fixed assets", icon: Building2, area: "erp.assets" },
      { href: "/erp/projects", label: "Projects", icon: Briefcase, area: "erp.projects" },
      TICKETS,
      { href: "/erp/renewals", label: "Renewals", icon: CalendarClock, area: "erp.renewals" },
    ],
  },
  {
    section: "System",
    items: [
      { href: "/integrations/dukaan", label: "Dukaan Express sync", icon: RefreshCw, area: "sys.dukaan" },
      { href: "/settings", label: "Settings & users", icon: Settings },
    ],
  },
];

function isActive(pathname: string, href: string, exact?: boolean) {
  const path = href.split("?")[0];
  return path === "/" || exact ? pathname === path : pathname === path || pathname.startsWith(`${path}/`);
}

function groupsFor(access: NavAccess): NavGroup[] {
  if (access.selfOnly) return [{ section: "", items: [...ME.items, TICKETS] }];
  const groups = [...NAV];
  groups.splice(groups.length - 1, 0, HRMS);
  if (access.me) groups.splice(1, 0, ME);
  const allowed = new Set(access.areas);
  return groups.map((g) => ({ ...g, items: g.items.filter((it) => !it.area || allowed.has(it.area)) })).filter((g) => g.items.length);
}

function Nav({ access, onNavigate }: { access: NavAccess; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav className="flex flex-col gap-4 px-3 py-4 text-sm">
      {groupsFor(access).map((g, gi) => (
        <div key={g.section || `top-${gi}`}>
          {g.section && <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/50">{g.section}</div>}
          {g.items.map((it) => (
            <Link
              key={it.href}
              href={it.href}
              onClick={onNavigate}
              className={cn(
                "flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sidebar-foreground/85 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                isActive(pathname, it.href, it.exact) && it.href.includes("?") === false && "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
                it.href.includes("?") && isActive(pathname, it.href, it.exact) && "text-sidebar-accent-foreground",
              )}
            >
              <it.icon className="size-4 shrink-0 opacity-80" />
              {it.label}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

export function AppShell({ user, access, children }: { user: { name: string; role: string }; access: NavAccess; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const brand = (
    <div className="flex items-center gap-2 px-5 pt-5">
      <div className="flex size-8 items-center justify-center rounded-lg bg-sidebar-primary font-bold text-sidebar-primary-foreground">V</div>
      <div className="leading-tight">
        <div className="font-semibold">Veloft One</div>
        <div className="text-[11px] text-sidebar-foreground/60">Veloft Private Limited</div>
      </div>
    </div>
  );
  const footer = (
    <div className="mt-auto border-t border-sidebar-border p-3">
      <div className="px-2 text-sm font-medium">{user.name}</div>
      <div className="px-2 pb-2 text-xs text-sidebar-foreground/60">{user.role}</div>
      {/* A plain post (not a server action): works even from a page loaded before the latest deploy. */}
      <form action="/api/auth/logout" method="post">
        <Button type="submit" variant="ghost" size="sm" className="w-full justify-start text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground">
          <LogOut /> Sign out
        </Button>
      </form>
    </div>
  );
  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col overflow-y-auto bg-sidebar text-sidebar-foreground lg:flex">
        {brand}
        <Nav access={access} />
        {footer}
      </aside>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="flex w-64 flex-col overflow-y-auto border-0 bg-sidebar p-0 text-sidebar-foreground">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          {brand}
          <Nav access={access} onNavigate={() => setOpen(false)} />
          {footer}
        </SheetContent>
      </Sheet>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background/90 px-4 py-2 backdrop-blur lg:hidden">
          <Button variant="ghost" size="icon" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu />
          </Button>
          <span className="font-semibold">Veloft One</span>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
