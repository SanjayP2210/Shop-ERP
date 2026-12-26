import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "@/lib/api-client";
import { session } from "@/lib/session";

/** Only a server that did not answer properly is asked again. A refusal would be the same the second time. */
const isTemporary = (error: Error) =>
  error instanceof ApiError && (error.code === "NETWORK_ERROR" || [502, 503, 504].includes(error.status));

export function createQueryClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, retry: (failures, error) => failures < 1 && isTemporary(error) },
      // Repeating a change could make it twice.
      mutations: { retry: false },
    },
  });
  // Nothing of one user or business may be shown to another.
  session.onScopeChange(() => client.clear());
  return client;
}
