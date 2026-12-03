/**
 * Result of a form Server Action. Errors are message keys (translated on the
 * client), never raw database or auth error text.
 */
export type ActionState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  success?: string;
  /** A value to show the user once, e.g. a newly issued link code. */
  value?: string;
};

export const initialActionState: ActionState = {};
