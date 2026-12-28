import { Lock } from "lucide-react";
import { Link, useParams } from "react-router";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { PageHeader } from "@/components/shared/page-header";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { formatTimestamp } from "@/lib/format";
import { useActorName } from "./actor";
import { type AuditRecordDetails, useAuditLog } from "./api";
import { historyPath } from "./history-path";
import { actionLabel, moduleOf, recordTypeLabel } from "./labels";
import { ValueComparison } from "./value-comparison";
import { isValues } from "./values";

function RecordedValues({ record: { valuesWithheld, before, after } }: { record: AuditRecordDetails }) {
  if (valuesWithheld) {
    return (
      <p className="flex gap-2 px-6 py-5 text-sm text-muted-foreground">
        <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
        The values of this record are not shown to you, because they can hold information that your role may not see,
        such as costs.
      </p>
    );
  }
  const [old, changed] = [before, after].map((values) => (isValues(values) ? values : null));
  if (!old && !changed) return <p className="px-6 py-5 text-sm text-muted-foreground">No values were recorded.</p>;
  return <ValueComparison before={old ?? null} after={changed ?? null} />;
}

export function AuditLogDetailsPage() {
  const { id = "" } = useParams();
  const { data: record, error, refetch } = useAuditLog(id);
  const nameOf = useActorName();
  const parents = [{ label: "Audit log", to: "/audit-logs" }];

  if (!record) {
    return (
      <>
        <PageHeader title="Audit record" parents={parents} />
        {error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingSkeleton />}
      </>
    );
  }
  const { action, entityType, entityId, userId, createdAt, requestId } = record;
  return (
    <>
      <PageHeader title={actionLabel(action)} parents={parents} description={formatTimestamp(createdAt)} />
      <div className="space-y-4">
        <DetailsCard title="Change">
          <DetailsList>
            <Detail label="User">{nameOf(userId)}</Detail>
            <Detail label="Date and time">{formatTimestamp(createdAt)}</Detail>
            <Detail label="Action">
              {actionLabel(action)} <span className="font-mono text-xs text-muted-foreground">{action}</span>
            </Detail>
            <Detail label="Module">{moduleOf(action)}</Detail>
            <Detail label="Record type">{recordTypeLabel(entityType)}</Detail>
            <Detail label="Record ID">
              <span className="font-mono text-xs">{entityId}</span>
            </Detail>
            <Detail label="User ID">
              {userId === null ? undefined : <span className="font-mono text-xs">{userId}</span>}
            </Detail>
            <Detail label="Request reference">
              {requestId === null ? undefined : <span className="font-mono text-xs">{requestId}</span>}
            </Detail>
          </DetailsList>
          <p className="mt-4 text-sm font-medium">
            <Link to={historyPath(record)} className="text-primary hover:underline">
              All changes of this record
            </Link>
          </p>
        </DetailsCard>
        <DetailsCard title="Values" isFlush>
          <RecordedValues record={record} />
        </DetailsCard>
      </div>
    </>
  );
}
