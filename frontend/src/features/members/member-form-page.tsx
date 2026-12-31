import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import * as z from "zod";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FormSection, TextField } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { ApiError } from "@/lib/api-client";
import { showServerErrors } from "@/lib/form-errors";
import { notifySaved } from "@/lib/notify";
import { useMembership } from "@/lib/permissions";
import { phone, requiredLine } from "@/lib/validation";
import { type NewMember, useAddMember } from "./api";
import { RoleField } from "./role-field";
import { roleCode, useKnownRoles } from "./roles";

const CRUMB = { label: "Users and members", to: "/members" };

/** Strict, because the API allows only a few attempts, and those that it refuses count too. */
const schema = z.object({
  emailOrPhone: requiredLine(254).refine(
    (value) => (value.includes("@") ? /^\S+@\S+$/.test(value) : phone.safeParse(value).success),
    "Enter an email address, or a mobile number of 6 to 15 digits",
  ),
  role: roleCode,
});

/** What to do about refusals that concern the person. The API sends them without a field. */
const ADVICE: Record<string, string> = {
  USER_NOT_FOUND:
    "Check how it is written in their account. A disabled account, or one of another business, cannot be added",
  MEMBER_EXISTS: "Look for them in the list of members. Somebody who was deactivated is activated there",
};

function MemberForm() {
  const add = useAddMember();
  const business = useMembership()?.businessName;
  const { nameOf } = useKnownRoles();
  const form = useForm<NewMember>({
    resolver: zodResolver(schema),
    defaultValues: { emailOrPhone: "", role: "" },
  });
  const { register, control, formState } = form;
  const { errors } = formState;
  const { leave, dialog } = useUnsavedChanges(formState.isDirty);
  const [review, setReview] = useState<NewMember>();

  const save = (member: NewMember) =>
    add.mutate(member, {
      onSuccess: (saved) => {
        notifySaved(saved);
        leave(`${CRUMB.to}/${saved.data.id}`);
      },
      onError: (error) => {
        const advice = error instanceof ApiError ? ADVICE[error.code] : undefined;
        if (!advice) return showServerErrors(form, error);
        form.setError(
          "emailOrPhone",
          { type: "server", message: `${error.message}. ${advice}.` },
          { shouldFocus: true },
        );
      },
      onSettled: () => setReview(undefined),
    });

  return (
    <>
      <FormPage
        submitLabel="Review"
        cancelTo={CRUMB.to}
        error={errors.root?.server?.message}
        isPending={add.isPending}
        onSubmit={() => void form.handleSubmit(setReview)()}
      >
        <FormSection
          title="Member"
          description="Only somebody who already has an account can be added. Accounts cannot be created here."
        >
          <TextField
            label="Email or mobile number"
            required
            autoCapitalize="none"
            spellCheck={false}
            hint="Write a mobile number as it is in their account, with the country code only if it has one there."
            error={errors.emailOrPhone?.message}
            {...register("emailOrPhone")}
          />
          <Controller
            control={control}
            name="role"
            render={({ field }) => (
              <RoleField value={field.value} onChange={field.onChange} error={errors.role?.message} />
            )}
          />
        </FormSection>
      </FormPage>
      <ConfirmDialog
        open={review !== undefined}
        title="Add this member?"
        confirmLabel="Add member"
        cancelLabel="Go back"
        variant="default"
        isPending={add.isPending}
        onCancel={() => setReview(undefined)}
        onConfirm={() => review && save(review)}
      >
        {review && (
          <span className="block font-medium wrap-anywhere text-foreground">
            {review.emailOrPhone} gets the role “{nameOf(review.role)}” in {business}
          </span>
        )}
        <span className="mt-2 block">
          They can open this business with that role at once, with their own password. ShopLedgix does not tell them, so
          let them know.
        </span>
      </ConfirmDialog>
      {dialog}
    </>
  );
}

export function NewMemberPage() {
  return (
    <>
      <PageHeader
        title="Add member"
        description="Lets somebody who has an account open this business."
        parents={[CRUMB]}
      />
      <MemberForm />
    </>
  );
}
