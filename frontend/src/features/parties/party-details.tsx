import { Pencil, Power } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { type Crumb, PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { formatTimestamp } from "@/lib/format";
import { stateLabel } from "@/lib/gst-states";
import { type PartyRecord, TRADE_TYPES } from "./schemas";
import type { usePartyActions } from "./use-party-actions";

/** What the details pages of suppliers and customers have in common. */
export function PartyDetails({
  party,
  summary,
  parent,
  actions,
  links,
  children,
}: {
  party: PartyRecord;
  /** Below the name, for example what kind of customer it is. */
  summary?: string;
  parent: Crumb;
  actions: ReturnType<typeof usePartyActions>;
  /** To what belongs to the party. */
  links?: ReactNode;
  /** More cards. */
  children: ReactNode;
}) {
  return (
    <>
      <PageHeader
        title={party.name}
        description={[TRADE_TYPES.find(({ value }) => value === party.tradeType)?.label, summary]
          .filter(Boolean)
          .join(" · ")}
        parents={[parent]}
        badge={<StatusBadge status={party.status} />}
        actions={
          <>
            {links}
            {actions.canToggle && (
              <Button variant="outline" disabled={actions.isPending} onClick={() => actions.toggle(party)}>
                <Power /> {party.status === "ACTIVE" ? "Deactivate" : "Activate"}
              </Button>
            )}
            {actions.canEdit && (
              <Button asChild>
                <Link to={`${parent.to}/${party.id}/edit`}>
                  <Pencil /> Edit
                </Link>
              </Button>
            )}
          </>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <DetailsCard title="Contact">
          <DetailsList>
            <Detail label="Contact person">{party.contactPerson ?? undefined}</Detail>
            <Detail label="Email">{party.email ?? undefined}</Detail>
            <Detail label="Mobile number">{party.phone ?? undefined}</Detail>
            <Detail label="Alternate phone">{party.alternatePhone ?? undefined}</Detail>
          </DetailsList>
        </DetailsCard>
        <DetailsCard title="Address, tax and licences">
          <DetailsList>
            <Detail label="GSTIN">{party.gstin ?? undefined}</Detail>
            <Detail label="State">{stateLabel(party.stateCode)}</Detail>
            <Detail label="PAN number">{party.pan ?? undefined}</Detail>
            <Detail label="Food licence number">{party.foodLicenceNumber ?? undefined}</Detail>
            <Detail label="D.L. number" wide>
              {party.drugLicenceNumbers?.replaceAll(",", ", ")}
            </Detail>
            <Detail label="Address" wide>
              {party.billingAddress ?? undefined}
            </Detail>
            <Detail label="City">{party.city ?? undefined}</Detail>
            <Detail label="PIN or postal code">{party.postalCode ?? undefined}</Detail>
            <Detail label="Country">{party.country ?? undefined}</Detail>
          </DetailsList>
        </DetailsCard>
        {children}
        <DetailsCard title="Record">
          <DetailsList>
            <Detail label="Notes" wide>
              {party.notes ?? undefined}
            </Detail>
            <Detail label="Created">{formatTimestamp(party.createdAt)}</Detail>
            <Detail label="Last changed">{formatTimestamp(party.updatedAt)}</Detail>
          </DetailsList>
        </DetailsCard>
      </div>
      {actions.dialog}
    </>
  );
}
