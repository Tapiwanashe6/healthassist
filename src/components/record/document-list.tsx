import { FileText } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextField } from "@/components/forms/form-controls";
import { SourceBadge } from "@/components/provenance/source-badge";
import type { DocumentEntry } from "@/lib/clinical";
import { DOCUMENT_CATEGORIES } from "@/lib/documents";
import {
  openDocument,
  uploadMyDocument,
  uploadPatientDocument,
  withdrawMyDocument,
} from "@/server/actions/record";

/**
 * Documents (D38). Opening one is audited and gives a link that works for 60
 * seconds. Patients may withdraw their own uploads, which hides them from
 * clinicians (kept in the audit log).
 */
export async function DocumentList({
  documents,
  audience,
}: {
  documents: DocumentEntry[];
  audience: "patient" | "doctor";
}) {
  const [t, format] = await Promise.all([getTranslations("record"), getFormatter()]);
  if (documents.length === 0)
    return <p className="text-muted-foreground text-sm">{t("noDocuments")}</p>;
  return (
    <ul className="divide-y">
      {documents.map((d) => (
        <li key={d.id} className="space-y-2 py-3 text-sm first:pt-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <FileText className="text-muted-foreground mt-0.5 size-4" aria-hidden="true" />
              <div>
                <p className="font-medium">{d.title}</p>
                <p className="text-muted-foreground text-xs">
                  {t(`documentCategory.${d.category}`)} ·{" "}
                  {d.hospitalName ?? t(audience === "patient" ? "addedByYou" : "addedByPatient")} ·{" "}
                  {format.dateTime(new Date(d.available_at ?? d.created_at), {
                    dateStyle: "medium",
                  })}{" "}
                  · {Math.max(1, Math.round(d.size_bytes / 1024))} KB
                </p>
              </div>
            </div>
            <SourceBadge
              source={d.uploader === "patient" ? "patient_reported" : "clinician_verified"}
            />
          </div>
          {d.status === "withdrawn" ? (
            <p className="text-muted-foreground text-xs">
              {t("documentWithdrawnNote", {
                date: format.dateTime(new Date(d.withdrawn_at!), { dateStyle: "medium" }),
              })}
            </p>
          ) : d.status === "quarantined" ? (
            // D53: the scan found something; the file was deleted and cannot be opened.
            <p
              role="status"
              className="bg-destructive-soft text-destructive rounded-md px-2.5 py-1.5 text-xs"
            >
              {t("documentQuarantinedNote")}
            </p>
          ) : null}
          {d.status !== "quarantined" && (
            <div className="flex flex-wrap items-start gap-3">
              <ActionForm
                action={openDocument}
                submitLabel={t("openDocument")}
                submitVariant="outline"
                inlineSubmit
                className="space-y-1"
              >
                <input type="hidden" name="documentId" value={d.id} />
              </ActionForm>
              {audience === "patient" && d.uploader === "patient" && d.status === "available" && (
                <details className="text-sm">
                  <summary className="text-brand-blue cursor-pointer pt-2 font-medium">
                    {t("withdrawDocument")}
                  </summary>
                  <ActionForm
                    action={withdrawMyDocument}
                    submitLabel={t("withdraw")}
                    submitVariant="destructive"
                    inlineSubmit
                    className="mt-2 space-y-3"
                  >
                    <input type="hidden" name="documentId" value={d.id} />
                    <TextField
                      name="reason"
                      id={`withdraw-reason-${d.id}`}
                      label={t("withdrawReason")}
                      maxLength={500}
                    />
                    <label className="flex items-start gap-3">
                      <input type="checkbox" name="confirm" className="mt-0.5 size-5 shrink-0" />
                      <span>{t("withdrawConfirm")}</span>
                    </label>
                  </ActionForm>
                </details>
              )}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Upload form: the file type is checked from its contents on the server. */
export async function DocumentUploadForm({
  patientId,
  hospitalId,
  encounterId,
}: {
  patientId: string;
  /** Present for doctors: the document belongs to this hospital. */
  hospitalId?: string;
  encounterId?: string;
}) {
  const t = await getTranslations("record");
  return (
    <ActionForm
      action={hospitalId ? uploadPatientDocument : uploadMyDocument}
      submitLabel={t("upload")}
      className="space-y-3"
    >
      <input type="hidden" name="patientId" value={patientId} />
      {hospitalId && <input type="hidden" name="hospitalId" value={hospitalId} />}
      {encounterId && <input type="hidden" name="encounterId" value={encounterId} />}
      <TextField name="title" id="doc-title" label={t("documentTitle")} required maxLength={200} />
      <SelectField
        name="category"
        id="doc-category"
        label={t("documentCategoryLabel")}
        defaultValue="other"
        options={DOCUMENT_CATEGORIES.map((c) => ({ value: c, label: t(`documentCategory.${c}`) }))}
      />
      <TextField
        name="file"
        id="doc-file"
        type="file"
        label={t("documentFile")}
        hint={t("documentFileHint")}
        accept="application/pdf,image/jpeg,image/png"
        required
      />
    </ActionForm>
  );
}
