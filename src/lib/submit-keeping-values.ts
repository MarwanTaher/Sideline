import { startTransition, type FormEvent } from "react";

/**
 * Submit a form through a `useActionState` action without React's automatic
 * form reset, so typed values stay in place after saving or an error.
 */
export function submitKeepingValues(dispatch: (data: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => dispatch(data));
  };
}
