import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { type Member, useIsOwn } from "./api";

/** The name of a member, which leads to their page. The signed-in user is marked. */
export function MemberName({ member }: { member: Member }) {
  const isOwn = useIsOwn();
  return (
    <span className="flex items-center gap-2">
      <Link to={`/members/${member.id}`} className="truncate font-medium hover:underline">
        {member.user.name}
      </Link>
      {isOwn(member) && <Badge variant="secondary">You</Badge>}
    </span>
  );
}
