import { useState } from "react";
import { toast } from "sonner";
import { ApiError } from "@/lib/api-client";
import { session } from "@/lib/session";

export function useSignOut() {
  const [isPending, setIsPending] = useState(false);
  const signOut = () => {
    setIsPending(true);
    session
      .signOut()
      .catch((error: unknown) => {
        const reason = error instanceof ApiError ? error.message : "Something went wrong.";
        toast.error(`You are still signed in. ${reason}`);
      })
      .finally(() => setIsPending(false));
  };
  return { signOut, isPending };
}
