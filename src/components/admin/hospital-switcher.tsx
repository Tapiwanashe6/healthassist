"use client";

import { useTransition } from "react";
import { Building2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { selectAdminHospital } from "@/server/actions/admin";

export function HospitalSwitcher({
  hospitals,
  currentId,
}: {
  hospitals: { id: string; name: string }[];
  currentId: string;
}) {
  const t = useTranslations("admin");
  const [pending, start] = useTransition();
  if (hospitals.length < 2) return null;
  return (
    <label className="mb-6 flex items-center gap-2 text-sm">
      <Building2 className="text-muted-foreground size-4" aria-hidden="true" />
      <span className="text-muted-foreground">{t("switchHospital")}</span>
      <select
        className="bg-card h-9 rounded-md border px-2"
        value={currentId}
        disabled={pending}
        onChange={(e) => {
          const id = e.target.value;
          start(() => selectAdminHospital(id));
        }}
      >
        {hospitals.map((h) => (
          <option key={h.id} value={h.id}>
            {h.name}
          </option>
        ))}
      </select>
    </label>
  );
}
