import { FileText } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { LicenceStatusBadge, type LicenceStatus } from "@/components/staff/licence-status-badge";
import { createClient } from "@/lib/supabase/server";
import type { Tables } from "@/types/database";

type Licence = Tables<"doctor_licence_overview">;

/**
 * A doctor's licences with their review outcome. Document links are signed
 * for five minutes with the viewer's own session, so storage RLS decides
 * whether the viewer may open them.
 */
export async function LicenceHistory({
  licences,
  emptyText,
}: {
  licences: Licence[];
  emptyText: string;
}) {
  if (!licences.length) return <p className="text-muted-foreground text-sm">{emptyText}</p>;

  const supabase = await createClient();
  const [tl, tc, format] = await Promise.all([
    getTranslations("licence"),
    getTranslations("common"),
    getFormatter(),
  ]);
  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });

  const links = await Promise.all(
    licences.map(async (l) => {
      if (!l.document_path) return null;
      const { data } = await supabase.storage
        .from("licence-documents")
        .createSignedUrl(l.document_path, 300);
      return data?.signedUrl ?? null;
    }),
  );

  return (
    <ul className="space-y-3">
      {licences.map((l, i) => (
        <li key={l.id} className="rounded-lg border p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-medium">{l.licence_number}</p>
              <p className="text-muted-foreground text-sm">{l.licensing_body}</p>
            </div>
            <LicenceStatusBadge status={l.status as LicenceStatus | null} />
          </div>
          <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-muted-foreground">{tl("issuedOn")}</dt>
              <dd>{l.issued_on ? date(l.issued_on) : "—"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{tl("expiresOn")}</dt>
              <dd>{date(l.expires_on)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{tl("submitted")}</dt>
              <dd>{date(l.submitted_at)}</dd>
            </div>
          </dl>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            {links[i] ? (
              <a
                href={links[i]}
                target="_blank"
                rel="noopener noreferrer"
                className="text-brand-blue inline-flex items-center gap-1 font-medium hover:underline"
              >
                <FileText className="size-4" aria-hidden="true" />
                {tc("viewDocument")}
              </a>
            ) : (
              <span className="text-muted-foreground">{tl("noDocument")}</span>
            )}
            {l.last_reviewed_at && (
              <span className="text-muted-foreground">
                {tl("reviewedOn", { date: date(l.last_reviewed_at) })}
                {l.last_method && ` · ${tl(`method.${l.last_method}`)}`}
                {l.last_evidence_reference &&
                  ` · ${tl("evidence", { reference: l.last_evidence_reference })}`}
              </span>
            )}
            {l.submitted_by !== l.doctor_id && (
              <span className="text-muted-foreground">{tl("submittedByHospital")}</span>
            )}
          </div>
          {l.last_decision === "rejected" && l.last_reason && (
            <p className="bg-destructive-soft text-destructive mt-2 rounded-md px-3 py-2 text-sm">
              {tl("reason", { reason: l.last_reason })}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
