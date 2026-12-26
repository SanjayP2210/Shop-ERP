import { toast } from "sonner";
import { ApiError } from "./api-client";
import type { Saved } from "./resource";

export function notifySaved({ message, warnings }: Pick<Saved<unknown>, "message" | "warnings">): void {
  toast.success(message);
  // Several lines of a document can have the same problem.
  for (const text of new Set(warnings.map(({ message }) => message))) toast.warning(`${text}.`, { duration: 15_000 });
}

export function notifyError(error: unknown): void {
  toast.error(error instanceof ApiError ? error.message : "Something went wrong. Try again.");
}
