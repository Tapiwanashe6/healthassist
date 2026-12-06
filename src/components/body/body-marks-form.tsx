"use client";

import { startTransition, useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { FormMessage, SubmitButton } from "@/components/forms/form-controls";
import { MARK_KINDS, SPOTS, spotKey, type BodyMark } from "@/lib/body-regions";
import { initialActionState, type ActionState } from "@/server/actions/types";
import { BodyFigure } from "./body-figure";

const GROUPS: { key: string; regions: string[] }[] = [
  { key: "headNeck", regions: ["head", "face", "eye", "ear", "neck"] },
  {
    key: "trunk",
    regions: ["chest", "upper_abdomen", "lower_abdomen", "groin", "shoulder", "hip"],
  },
  { key: "arms", regions: ["upper_arm", "elbow", "forearm", "hand"] },
  { key: "legs", regions: ["thigh", "knee", "lower_leg", "foot"] },
  {
    key: "back",
    regions: [
      "back_of_head",
      "back_of_neck",
      "upper_back",
      "lower_back",
      "buttocks",
      "back_of_thigh",
      "calf",
      "heel",
    ],
  },
];

/**
 * D48: mark where a symptom is. The checkbox list is the control (keyboard
 * and screen-reader friendly); the figure mirrors it and can be clicked.
 */
export function BodyMarksForm({
  action,
  hidden,
  initial,
  submitLabel,
}: {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  hidden: Record<string, string>;
  initial: BodyMark[];
  submitLabel: string;
}) {
  const t = useTranslations();
  const tb = useTranslations("body");
  const [state, formAction, pending] = useActionState(action, initialActionState);
  const [selected, setSelected] = useState(() => new Set(initial.map(spotKey)));
  const byKey = new Map(initial.map((m) => [spotKey(m), m]));
  const toggle = (key: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const label = (region: string, side: string | null) =>
    side
      ? tb("withSide", { side: tb(`sides.${side}`), region: tb(`regions.${region}`) })
      : tb(`regions.${region}`);

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <FormMessage messageKey={state.error} />
      {state.success && (
        <p role="status" className="bg-success-soft text-success rounded-lg px-3 py-2.5 text-sm">
          {t(state.success)}
        </p>
      )}
      <BodyFigure
        selected={selected}
        onToggle={toggle}
        labels={{
          front: tb("front"),
          back: tb("back"),
          right: tb("sides.right"),
          left: tb("sides.left"),
        }}
      />
      <p className="text-muted-foreground text-sm">{tb("hint")}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {GROUPS.map((g) => (
          <fieldset key={g.key} className="rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">{tb(`groups.${g.key}`)}</legend>
            <ul className="space-y-2">
              {SPOTS.filter((s) => g.regions.includes(s.region)).map((s) => {
                const on = selected.has(s.key);
                const prior = byKey.get(s.key);
                const id = `spot-${s.key.replace(":", "-")}`;
                return (
                  <li key={s.key} className="text-sm">
                    <label htmlFor={id} className="flex items-center gap-2">
                      <input
                        id={id}
                        type="checkbox"
                        name="spot"
                        value={s.key}
                        checked={on}
                        onChange={() => toggle(s.key)}
                        className="size-4"
                      />
                      {label(s.region, s.side)}
                    </label>
                    {on && (
                      <div className="mt-1 ml-6 grid gap-2 sm:grid-cols-2">
                        <select
                          name={`kind:${s.key}`}
                          aria-label={tb("kindFor", { place: label(s.region, s.side) })}
                          defaultValue={prior?.kind ?? "pain"}
                          className="border-input h-9 rounded-md border bg-transparent px-2 text-sm"
                        >
                          {MARK_KINDS.map((k) => (
                            <option key={k} value={k}>
                              {tb(`kinds.${k}`)}
                            </option>
                          ))}
                        </select>
                        <input
                          name={`note:${s.key}`}
                          aria-label={tb("noteFor", { place: label(s.region, s.side) })}
                          placeholder={tb("notePlaceholder")}
                          defaultValue={prior?.note ?? ""}
                          maxLength={200}
                          className="border-input h-9 rounded-md border bg-transparent px-2 text-sm"
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </fieldset>
        ))}
      </div>
      <SubmitButton pending={pending}>{submitLabel}</SubmitButton>
    </form>
  );
}
