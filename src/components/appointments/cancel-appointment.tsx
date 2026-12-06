import { useTranslations } from "next-intl";
import { ActionForm } from "@/components/forms/action-form";
import { TextAreaField } from "@/components/forms/form-controls";
import type { ActionState } from "@/server/actions/types";

/** Cancelling always asks for a reason; the form stays folded until needed. */
export function CancelAppointment({
  appointmentId,
  action,
}: {
  appointmentId: string;
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
}) {
  const t = useTranslations("appointments");
  return (
    <details className="group text-sm">
      <summary className="text-destructive cursor-pointer font-medium select-none hover:underline">
        {t("cancel")}
      </summary>
      <ActionForm
        action={action}
        submitLabel={t("confirmCancel")}
        submitVariant="destructive"
        className="mt-3"
      >
        <input type="hidden" name="appointmentId" value={appointmentId} />
        <TextAreaField
          name="reason"
          id={`cancel-reason-${appointmentId}`}
          label={t("cancelReason")}
          required
          minLength={3}
          maxLength={500}
        />
      </ActionForm>
    </details>
  );
}
