import { db } from "@/server/db";
import { requireUser } from "@/server/auth/session";
import { AREAS, canView, type Area } from "@/lib/permissions";
import { AppShell } from "@/components/app-shell";
import { logoutAction } from "@/app/login/actions";
import { PageHeader, Panel } from "@/components/page";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { setFirstPasswordAction } from "./me/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Self-service employees share this layout (for /me); every page checks its own access again.
  const user = await requireUser({ employee: true });
  const linked = await db.employee.count({ where: { userId: user.id } });
  const access = { selfOnly: user.role === "EMPLOYEE", areas: AREAS.filter((a) => canView(user, a.key as Area)).map((a) => a.key), me: linked > 0 };
  return (
    <AppShell user={{ name: user.name, role: user.roleName }} access={access} logout={logoutAction}>
      {user.mustChangePassword ? (
        // The password was issued by someone else (e.g. emailed): set your own before using the app.
        <>
          <PageHeader title={`Welcome, ${user.name.split(" ")[0]}!`} description="Before you start, set a password only you know." />
          <Panel title="Set your password" className="max-w-lg">
            <ActionForm action={setFirstPasswordAction} className="grid gap-3">
              <Field label="Temporary password (from your welcome email)" name="current" type="password" autoComplete="current-password" required />
              <Field label="New password" name="next" type="password" autoComplete="new-password" required hint="At least 8 characters, with letters and numbers" />
              <div>
                <SubmitButton>Save and continue</SubmitButton>
              </div>
            </ActionForm>
          </Panel>
        </>
      ) : (
        children
      )}
    </AppShell>
  );
}
