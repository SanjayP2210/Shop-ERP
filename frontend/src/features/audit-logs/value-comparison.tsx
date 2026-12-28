import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { type Values, fieldLabel, isSame, isSecret, isValues, storedValue } from "./values";

function Muted({ children }: { children: string }) {
  return <span className="text-muted-foreground italic">{children}</span>;
}

function ValueView({ value: shown }: { value: unknown }) {
  if (shown === null) return <Muted>None</Muted>;
  if (shown === "") return <Muted>Empty</Muted>;
  if (typeof shown === "boolean") return shown ? "Yes" : "No";
  if (Array.isArray(shown)) {
    if (shown.length === 0) return <Muted>Empty list</Muted>;
    return (
      <ol className="list-decimal space-y-2 pl-5">
        {shown.map((each: unknown, index) => (
          <li key={index}>
            <ValueView value={each} />
          </li>
        ))}
      </ol>
    );
  }
  if (isValues(shown)) {
    const entries = Object.entries(shown);
    if (entries.length === 0) return <Muted>Nothing</Muted>;
    return (
      <dl className="space-y-1">
        {entries.map(([field, nested]) => (
          <div key={field} className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground">{fieldLabel(field)}:</dt>
            <dd className="min-w-0">
              <FieldValue field={field} value={nested} />
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  return typeof shown === "string" || typeof shown === "number" ? shown : <Muted>Not readable</Muted>;
}

function FieldValue({ field, value }: { field: string; value: unknown }) {
  return isSecret(field) ? <Muted>Hidden</Muted> : <ValueView value={value} />;
}

const cell = "px-3 py-2.5 align-top whitespace-pre-wrap break-words first:pl-4 last:pr-4";

/** The values of a change side by side, or those of a record that was only created or only deleted. */
export function ValueComparison({
  entityType,
  before,
  after,
}: {
  entityType: string;
  before: Values | null;
  after: Values | null;
}) {
  const fields = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  const sides = [
    ...(before ? [{ title: "Before", values: before }] : []),
    ...(after ? [{ title: "After", values: after }] : []),
  ];
  return (
    <Table aria-label="Values" className="table-fixed">
      <TableHeader>
        <TableRow className="bg-muted/40 hover:bg-muted/40">
          <TableHead className="w-1/4 pl-4 text-xs text-muted-foreground">Field</TableHead>
          {sides.map(({ title }) => (
            <TableHead key={title} className="px-3 text-xs text-muted-foreground">
              {title}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {fields.map((field) => {
          // A field that was recorded on one side only says nothing about whether it changed.
          const isChanged =
            before &&
            after &&
            Object.hasOwn(before, field) &&
            Object.hasOwn(after, field) &&
            !isSame(before[field], after[field]);
          return (
            <TableRow key={field}>
              <TableHead scope="row" className={`${cell} h-auto font-medium`}>
                {fieldLabel(field)}
                {isChanged && (
                  <Badge variant="secondary" className="ml-2">
                    Changed
                  </Badge>
                )}
              </TableHead>
              {sides.map(({ title, values }) => (
                <TableCell key={title} className={cell}>
                  {Object.hasOwn(values, field) ? (
                    <FieldValue field={field} value={storedValue(entityType, field, values[field])} />
                  ) : (
                    <Muted>Not recorded</Muted>
                  )}
                </TableCell>
              ))}
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
