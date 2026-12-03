"use client";

import { useFormStatus } from "react-dom";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export function SubmitButton({
  children,
  className,
  variant = "default",
  pending: pendingProp,
}: {
  children: React.ReactNode;
  className?: string;
  variant?: "default" | "destructive" | "outline";
  /** For forms submitted via onSubmit, where useFormStatus does not apply. */
  pending?: boolean;
}) {
  const formStatus = useFormStatus();
  const pending = pendingProp ?? formStatus.pending;
  return (
    <Button
      type="submit"
      size="lg"
      variant={variant}
      className={cn("w-full", className)}
      disabled={pending}
      aria-busy={pending}
    >
      {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
      {children}
    </Button>
  );
}

/** Announces a form-level error or success message. `messageKey` is a translation key. */
export function FormMessage({
  messageKey,
  tone = "error",
  namespace,
}: {
  messageKey?: string;
  tone?: "error" | "success";
  namespace?: string;
}) {
  const t = useTranslations(namespace);
  if (!messageKey) return null;
  const Icon = tone === "error" ? AlertCircle : CheckCircle2;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm",
        tone === "error" ? "bg-destructive-soft text-destructive" : "bg-success-soft text-success",
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{t(messageKey)}</span>
    </div>
  );
}

/** `id` defaults to `name`; pass one when the same field appears twice on a page. */
export function TextField({
  name,
  id = name,
  label,
  error,
  hint,
  className,
  ...inputProps
}: React.ComponentProps<"input"> & { name: string; label: string; error?: string; hint?: string }) {
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        name={name}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={cn(hint && hintId, error && errorId) || undefined}
        className="h-11 text-base"
        {...inputProps}
      />
      {hint && !error && (
        <p id={hintId} className="text-muted-foreground text-xs">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  );
}

export function SelectField({
  name,
  id = name,
  label,
  options,
  defaultValue,
  placeholder,
  required,
  className,
}: {
  name: string;
  id?: string;
  label: string;
  options: { value: string; label: string }[];
  defaultValue?: string;
  placeholder?: string;
  required?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        name={name}
        required={required}
        defaultValue={defaultValue ?? ""}
        className="border-input h-11 w-full rounded-md border bg-transparent px-3 text-base"
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function TextAreaField({
  name,
  id = name,
  label,
  className,
  ...props
}: React.ComponentProps<"textarea"> & { name: string; label: string }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      <textarea
        id={id}
        name={name}
        rows={3}
        className="border-input w-full rounded-md border bg-transparent px-3 py-2 text-base"
        {...props}
      />
    </div>
  );
}
