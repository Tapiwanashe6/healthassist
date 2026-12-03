import { startTransition } from "react";

/**
 * onSubmit handler that runs a useActionState action without React's
 * automatic form reset, so a refused submission keeps what the user typed.
 */
export function submitWithoutReset(action: (data: FormData) => void) {
  return (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => action(data));
  };
}
