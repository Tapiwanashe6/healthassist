"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormMessage, SelectField, TextField } from "@/components/forms/form-controls";
import { createClient } from "@/lib/supabase/client";
import { attachLicenceDocument, submitLicence } from "@/server/actions/licences";

const MAX_BYTES = 10 * 1024 * 1024;
const TYPES = ["application/pdf", "image/jpeg", "image/png"];

/**
 * Creates the licence record (status: pending), then uploads the document
 * straight to private storage under {doctor}/{licence}/ and records its path.
 * Used by the doctor and by admins of the doctor's hospitals.
 * Uploading never verifies anything: a licence verification officer must (D23).
 */
export function LicenceSubmitForm({
  doctorId,
  authorities,
}: {
  doctorId: string;
  authorities: { id: string; name: string }[];
}) {
  const t = useTranslations();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get("document");
    const upload = file instanceof File && file.size > 0 ? file : null;
    setError(undefined);
    setDone(false);

    if (upload && (upload.size > MAX_BYTES || !TYPES.includes(upload.type))) {
      setError("errors.upload_failed");
      return;
    }

    startTransition(async () => {
      const result = await submitLicence({
        doctorId,
        authorityId: String(data.get("authorityId") ?? ""),
        licenceNumber: String(data.get("licenceNumber") ?? ""),
        issuedOn: String(data.get("issuedOn") ?? ""),
        expiresOn: String(data.get("expiresOn") ?? ""),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (upload) {
        const ext =
          upload.type === "application/pdf" ? "pdf" : upload.type === "image/png" ? "png" : "jpg";
        const path = `${doctorId}/${result.licenceId}/licence.${ext}`;
        const { error: uploadError } = await createClient()
          .storage.from("licence-documents")
          .upload(path, upload, { contentType: upload.type, upsert: false });
        const attached =
          !uploadError && (await attachLicenceDocument(doctorId, result.licenceId, path)).ok;
        if (!attached) {
          // The licence exists (pending) without a document; tell the doctor.
          setError("errors.upload_failed");
          router.refresh();
          return;
        }
      }
      form.reset();
      setDone(true);
      router.refresh();
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <FormMessage messageKey={error} />
      {done && (
        <p role="status" className="bg-success-soft text-success rounded-lg px-3 py-2.5 text-sm">
          {t("doctor.submitted")}
        </p>
      )}
      <TextField name="licenceNumber" label={t("licence.number")} required autoComplete="off" />
      <SelectField
        name="authorityId"
        label={t("licence.authority")}
        required
        placeholder={t("licence.authorityPlaceholder")}
        options={authorities.map((a) => ({ value: a.id, label: a.name }))}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="issuedOn" type="date" label={t("licence.issuedOn")} />
        <TextField name="expiresOn" type="date" label={t("licence.expiresOn")} required />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="document" className="text-sm font-medium">
          {t("doctor.document")}
        </label>
        <input
          id="document"
          name="document"
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
          className="file:bg-secondary block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:px-3 file:py-2 file:font-medium"
        />
      </div>
      <Button type="submit" size="lg" className="w-full" disabled={pending} aria-busy={pending}>
        {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
        {t("doctor.submit")}
      </Button>
    </form>
  );
}
