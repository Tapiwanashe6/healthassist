"use client";

import { startTransition, useActionState, useEffect, useOptimistic, useRef } from "react";
import { Loader2, SendHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { FormMessage } from "@/components/forms/form-controls";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { sendPreConsultationMessage } from "@/server/actions/pre-consultation";
import { initialActionState } from "@/server/actions/types";
import { MessageBubble } from "./message-bubble";

/**
 * The patient's message box. While the assistant is working, the message is
 * shown at once with a typing indicator. Replies arrive whole: each one has
 * passed the safety checks before it is shown (ARCHITECTURE §8).
 */
export function ChatComposer({ preConsultationId }: { preConsultationId: string }) {
  const t = useTranslations("preConsultation");
  const [state, formAction, pending] = useActionState(
    sendPreConsultationMessage,
    initialActionState,
  );
  const [optimistic, showOptimistic] = useOptimistic<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // Clear the box once the message is saved (also when only the reply failed).
  useEffect(() => {
    if (state.success || state.value === "saved") formRef.current?.reset();
  }, [state]);

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = String(data.get("content") ?? "").trim();
    if (!text) return;
    startTransition(() => {
      showOptimistic(text);
      formAction(data);
    });
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      formRef.current?.requestSubmit();
    }
  }

  return (
    <div className="space-y-4">
      {optimistic && (
        <div className="space-y-3">
          <MessageBubble role="patient" content={optimistic} />
          <p role="status" className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            {t("typing")}
          </p>
        </div>
      )}
      <form ref={formRef} onSubmit={onSubmit} className="space-y-3">
        <FormMessage messageKey={state.error} />
        <input type="hidden" name="preConsultationId" value={preConsultationId} />
        <div className="space-y-1.5">
          <Label htmlFor="pc-message">{t("messageLabel")}</Label>
          <textarea
            id="pc-message"
            name="content"
            rows={3}
            required
            maxLength={2000}
            placeholder={t("messagePlaceholder")}
            onKeyDown={onKeyDown}
            disabled={pending}
            className="border-input w-full rounded-md border bg-transparent px-3 py-2 text-base"
          />
        </div>
        <Button type="submit" size="lg" disabled={pending} aria-busy={pending}>
          {pending ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <SendHorizontal aria-hidden="true" />
          )}
          {t("send")}
        </Button>
      </form>
    </div>
  );
}
