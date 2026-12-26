import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import { ApiError } from "./api-client";

/** The messages of the API start with the technical name of the field, which its label already says. */
function readable({ field, message }: { field: string; message: string }): string {
  const name = field.split(".").at(-1) ?? field;
  return message.startsWith(`${name} `) ? `This field ${message.slice(name.length + 1)}` : message;
}

/** Shows what the API refused next to the fields of a form, and everything else above them. */
export function showServerErrors<Input extends FieldValues, Context, Output>(
  form: UseFormReturn<Input, Context, Output>,
  error: unknown,
): void {
  const known = form.getValues();
  const { fieldErrors, message, requestId, status } =
    error instanceof ApiError ? error : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Try again.");
  const matched = fieldErrors.filter(({ field }) => (field.split(".")[0] ?? "") in known);
  matched.forEach((problem, index) =>
    form.setError(
      problem.field as Path<Input>,
      { type: "server", message: readable(problem) },
      { shouldFocus: index === 0 },
    ),
  );
  if (matched.length > 0 && matched.length === fieldErrors.length) return;
  const others = fieldErrors.filter((problem) => !matched.includes(problem)).map((problem) => problem.message);
  const reference = status >= 500 && requestId ? ` (reference ${requestId})` : "";
  form.setError("root.server", { type: "server", message: [message, ...others].join(". ") + reference });
}
