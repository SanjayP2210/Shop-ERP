import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm, useWatch } from "react-hook-form";
import * as z from "zod";
import { FormDialog } from "@/components/shared/form-dialog";
import { showServerErrors } from "@/lib/form-errors";
import { notifySaved } from "@/lib/notify";
import { type Member, useChangeRole } from "./api";
import { RoleField } from "./role-field";
import { roleCode, useKnownRoles } from "./roles";

const schemaFor = (current: string) =>
  z.object({ role: roleCode.refine((code) => code !== current, "They already have this role") });

/** Gives a member another role. If the API refuses it, its reason stays in the dialog. */
export function RoleDialog({ member: { id, user, role }, onClose }: { member: Member; onClose: () => void }) {
  const change = useChangeRole();
  const { nameOf } = useKnownRoles();
  const form = useForm<{ role: string }>({
    resolver: zodResolver(schemaFor(role.code)),
    defaultValues: { role: "" },
  });
  const { control, formState } = form;
  const { errors } = formState;
  const chosen = useWatch({ control, name: "role" }).trim();

  const save = form.handleSubmit(async (changes) => {
    try {
      notifySaved(await change.mutateAsync({ id, changes }));
      onClose();
    } catch (error) {
      showServerErrors(form, error);
    }
  });

  return (
    <FormDialog
      title={`Change the role of ${user.name}`}
      description={`Their role now is “${role.name}”.`}
      submitLabel="Change role"
      error={errors.root?.server?.message}
      isPending={formState.isSubmitting}
      onSubmit={() => void save()}
      onClose={onClose}
      className="wrap-anywhere"
    >
      <Controller
        control={control}
        name="role"
        render={({ field }) => <RoleField value={field.value} onChange={field.onChange} error={errors.role?.message} />}
      />
      {chosen && chosen !== role.code && (
        <p className="text-sm">
          {user.name} goes from “{nameOf(role.code)}” to “{nameOf(chosen)}”. This applies from the next thing they open
          or save.
        </p>
      )}
    </FormDialog>
  );
}
