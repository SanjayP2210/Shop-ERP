import type { Location } from "react-router";

/** What a redirect to sign-in remembers. */
export const rememberLocation = ({ pathname, search }: Location) => ({ from: `${pathname}${search}` });

/** The page that the user wanted, always inside the application. */
export function returnTo(state: unknown): string {
  const from = typeof state === "object" && state && "from" in state ? state.from : undefined;
  return typeof from === "string" && /^\/(?![/\\])/.test(from) ? from : "/";
}
