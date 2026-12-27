import { useState } from "react";
import { FormField, TextField } from "@/components/shared/form-fields";
import { SimpleSelect } from "@/components/shared/simple-select";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { useKnownRoles, useOwnersOnlyHint } from "./roles";

/** Not the code of any role. */
const OTHER = "__other__";

/** Chooses a role by its code. The code of one that nobody has yet has to be typed, because no list contains it. */
export function RoleField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (code: string) => void;
  error?: string;
}) {
  const { options, error: failure, refetch } = useKnownRoles();
  const hint = useOwnersOnlyHint();
  const [isOther, setIsOther] = useState(false);

  if (failure && !options) return <ErrorState error={failure} onRetry={() => void refetch()} />;
  if (!options) return <LoadingSkeleton lines={2} label="Loading the roles" />;
  return (
    <>
      <FormField label="Role" required error={isOther ? undefined : error} hint={hint}>
        {(props) => (
          <SimpleSelect
            {...props}
            label="Role"
            placeholder="Choose a role"
            className="w-full bg-card"
            value={isOther ? OTHER : value}
            onChange={(chosen) => {
              setIsOther(chosen === OTHER);
              onChange(chosen === OTHER ? "" : chosen);
            }}
            options={[...options, { value: OTHER, label: "Another role…" }]}
          />
        )}
      </FormField>
      {isOther && (
        <TextField
          label="Code of the role"
          required
          autoCapitalize="none"
          spellCheck={false}
          hint="The list has only the roles that somebody already has. The server checks the code."
          error={error}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </>
  );
}
