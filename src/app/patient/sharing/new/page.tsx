import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/layout/page-header";
import { ShareForm, type Recipient, type ResourceType } from "@/components/patient/share-form";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Share your health record" };

export default async function NewSharePage({ searchParams }: PageProps<"/patient/sharing/new">) {
  const viewer = await requireWorkspace("patient");
  const { to } = await searchParams;
  const supabase = await createClient();
  const t = await getTranslations("sharing");

  const [
    { data: recipients, error: rError },
    { data: exposure, error: eError },
    { data: policies, error: pError },
  ] = await Promise.all([
    supabase.rpc("get_sharing_recipients"),
    // Full-history preview returns a count for every record type.
    supabase.rpc("preview_consent_exposure", { p_scope: "full_history" }),
    supabase
      .from("consent_policies")
      .select("id, title, version, summary, body, locale")
      .eq("kind", "record_sharing")
      .eq("jurisdiction_code", viewer.jurisdictionCode)
      .in("locale", [viewer.locale, "en"])
      .lte("effective_from", new Date().toISOString())
      .order("version", { ascending: false }),
  ]);
  if (rError || eError || pError) throw new Error("Could not load sharing options");
  const policy = policies.find((p) => p.locale === viewer.locale) ?? policies[0];
  if (!policy) throw new Error("No record-sharing policy is in effect");

  const counts = Object.fromEntries(
    exposure.map((e) => [e.resource_type, e.record_count]),
  ) as Record<ResourceType, number>;
  const options: Recipient[] = recipients.map((r) => ({
    value: `${r.kind}:${r.id}`,
    kind: r.kind as Recipient["kind"],
    name: r.name,
    detail: r.detail,
  }));

  return (
    <>
      <PageHeader title={t("newTitle")} description={t("newSubtitle")} />
      <ShareForm
        recipients={options}
        counts={counts}
        policy={policy}
        defaultRecipient={typeof to === "string" ? to : undefined}
      />
    </>
  );
}
