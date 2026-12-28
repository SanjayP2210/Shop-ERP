import { useUserName } from "@/lib/business";

/** Who acted, as far as this user may know. */
export function useActorName(): (userId: string | null) => string {
  const nameOf = useUserName();
  // Null if an operator ran it on the server. Names need the permission to see users.
  return (userId) => (userId === null ? "Operator" : (nameOf(userId) ?? `User ${userId.slice(-8)}`));
}
