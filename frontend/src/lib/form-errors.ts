import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import { ApiError, type FieldError } from "./api-client";

/** The messages of the API start with the technical name of the field, which its label already says. */
function readable({ field, message }: { field: string; message: string }): string {
  const name = field.split(".").at(-1) ?? field;
  return message.startsWith(`${name} `) ? `This field ${message.slice(name.length + 1)}` : message;
}

/** What the API refused, in one text. Problems with a line of a document say which line. */
export function describeError(error: unknown): string {
  if (!(error instanceof ApiError)) return "Something went wrong. Try again.";
  const { message, fieldErrors, requestId, status } = error;
  const details = fieldErrors.map((problem) => {
    const line = /^items\.(\d+)\./.exec(problem.field)?.[1];
    return line === undefined ? problem.message : `Line ${Number(line) + 1}: ${problem.message}`;
  });
  // The general message often repeats the only problem, which may also say the line.
  const isRepeated = fieldErrors.some((problem) => problem.message === message);
  return (
    (isRepeated ? details : [message, ...details]).join(". ") +
    (status >= 500 && requestId ? ` (reference ${requestId})` : "")
  );
}

/**
 * The API names the lines of the request that was sent. A form can have other lines, for example one for each line
 * of an invoice, of which only some are sent.
 *
 * @param fields The field of the form for each line of the request.
 */
export function withFormFields(error: unknown, fields: readonly string[]): unknown {
  if (!(error instanceof ApiError)) return error;
  const fieldErrors = error.fieldErrors.map((problem) => ({
    ...problem,
    field: problem.field.replace(/^items\.(\d+)\.\w+/, (all, index) => fields[Number(index)] ?? all),
  }));
  return new ApiError(error.status, error.code, error.message, { fieldErrors, requestId: error.requestId });
}

/** Whether a change may have been saved although the request failed, because no usable answer arrived. */
export const isUncertain = (error: unknown) => error instanceof ApiError && (error.status === 0 || error.status >= 500);

/**
 * The API has looked at the request and refused it, so nothing of it is recorded. Not so for CONCURRENT_CHANGE, which
 * a repeat gets while the first request is still running and may yet be saved.
 */
export const isRefused = (error: unknown) =>
  error instanceof ApiError && [400, 409, 422].includes(error.status) && error.code !== "CONCURRENT_CHANGE";

/** Shows what the API refused next to the fields of a form, and what has no field with the form as a whole. */
export function showServerErrors<Input extends FieldValues, Context, Output>(
  form: UseFormReturn<Input, Context, Output>,
  error: unknown,
): void {
  const known = form.getValues();
  const { fieldErrors, message, requestId, status, code } =
    error instanceof ApiError ? error : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Try again.");
  const matched = fieldErrors.filter(({ field }) => (field.split(".")[0] ?? "") in known);
  matched.forEach((problem, index) =>
    form.setError(
      problem.field as Path<Input>,
      { type: "server", message: readable(problem) },
      { shouldFocus: index === 0 },
    ),
  );
  // The line of a document has no input for some problems, and then nothing else would show them.
  const hasInput = ({ field }: FieldError) => form.getFieldState(field as Path<Input>).error?.ref !== undefined;
  const others = fieldErrors.filter((problem) => !matched.includes(problem) || !hasInput(problem));
  if (fieldErrors.length > 0 && others.length === 0) return;
  const rest = new ApiError(status, code, message, { fieldErrors: others, requestId });
  form.setError("root.server", { type: "server", message: describeError(rest) });
}
