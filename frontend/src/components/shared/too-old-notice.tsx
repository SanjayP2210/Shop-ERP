import { useIsTooOld } from "@/lib/business";

export function TooOldNotice({ date }: { date: string }) {
  if (!useIsTooOld(date || "9999-12-31")) return null;
  return (
    <p className="text-sm text-warning">
      This is dated more than 7 days ago. Only the owner may record it, so the server will refuse it.
    </p>
  );
}
