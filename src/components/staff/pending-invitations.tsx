import { MailPlus } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { createClient } from "@/lib/supabase/server";
import { acceptInvitation } from "@/server/actions/onboarding";

/** Invitations for the signed-in user's confirmed email. Renders nothing if none. */
export async function PendingInvitations() {
  const supabase = await createClient();
  const { data } = await supabase.rpc("get_my_invitations");
  if (!data?.length) return null;
  const [t, format] = await Promise.all([getTranslations("invitations"), getFormatter()]);

  return (
    <section className="mb-6 space-y-3">
      {data.map((inv) => (
        <div
          key={inv.id}
          className="border-brand-blue/30 bg-secondary flex flex-col gap-4 rounded-xl border p-5 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3">
            <MailPlus className="text-brand-blue mt-0.5 size-5 shrink-0" aria-hidden="true" />
            <div>
              <p className="text-primary font-semibold">{t("title")}</p>
              <p className="text-sm">
                {t("body", { hospital: inv.hospital_name, role: inv.role })}
              </p>
              <p className="text-muted-foreground text-xs">
                {[
                  inv.department_name && t("department", { name: inv.department_name }),
                  t("expires", {
                    date: format.dateTime(new Date(inv.expires_at), { dateStyle: "medium" }),
                  }),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
          </div>
          <ActionForm
            action={acceptInvitation}
            submitLabel={t("accept")}
            inlineSubmit
            className="shrink-0"
          >
            <input type="hidden" name="invitationId" value={inv.id} />
          </ActionForm>
        </div>
      ))}
    </section>
  );
}
