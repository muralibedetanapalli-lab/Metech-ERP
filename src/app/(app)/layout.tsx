import { db } from "@/server/db";
import { requireUser } from "@/server/auth/session";
import { ROLE_LABEL, can } from "@/lib/permissions";
import { AppShell } from "@/components/app-shell";
import { logoutAction } from "@/app/login/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Self-service employees share this layout (for /me); every page checks its own access again.
  const user = await requireUser({ employee: true });
  const linked = await db.employee.count({ where: { userId: user.id } });
  const access = { selfOnly: user.role === "EMPLOYEE", hr: can(user.role, "hr.read"), me: linked > 0 };
  return (
    <AppShell user={{ name: user.name, role: ROLE_LABEL[user.role] }} access={access} logout={logoutAction}>
      {children}
    </AppShell>
  );
}
