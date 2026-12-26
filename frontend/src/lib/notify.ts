import { toast } from "sonner";
import { ApiError } from "./api-client";
import type { Saved } from "./resource";

export function notifySaved({ message, warnings }: Pick<Saved<unknown>, "message" | "warnings">): void {
  toast.success(message);
  for (const warning of warnings) toast.warning(`${warning.message}. Check that it is not a duplicate.`);
}

export function notifyError(error: unknown): void {
  toast.error(error instanceof ApiError ? error.message : "Something went wrong. Try again.");
}
