import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { FormError, SubmitButton } from "@/components/shared/form-fields";
import { PasswordField } from "@/components/shared/password-field";
import { Button } from "@/components/ui/button";
import { showServerErrors } from "@/lib/form-errors";
import { notifyError } from "@/lib/notify";
import { NEW_PASSWORD_HINT, NOT_REPEATED, isRepeated, newPasswordFields } from "./new-password";
import { platformSession, usePlatformSession } from "./platform-session";

const schema = z
  .object({ currentPassword: z.string().min(1, "Enter your current password").max(128), ...newPasswordFields })
  .refine(isRepeated, NOT_REPEATED);
const EMPTY = { currentPassword: "", newPassword: "", repeated: "" };

function ChangePassword() {
  const form = useForm({ resolver: zodResolver(schema), defaultValues: EMPTY });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async ({ currentPassword, newPassword }) => {
    try {
      await platformSession.changePassword(currentPassword, newPassword);
      form.reset(EMPTY);
      toast.success("Password changed. You are signed out everywhere else.");
    } catch (error) {
      showServerErrors(form, error);
    }
  });

  return (
    <DetailsCard title="Change password">
      <form noValidate className="max-w-sm space-y-4" onSubmit={(event) => void submit(event)}>
        <FormError message={errors.root?.server?.message} />
        <PasswordField
          label="Current password"
          autoComplete="current-password"
          error={errors.currentPassword?.message}
          {...form.register("currentPassword")}
        />
        <PasswordField
          label="New password"
          autoComplete="new-password"
          hint={NEW_PASSWORD_HINT}
          error={errors.newPassword?.message}
          {...form.register("newPassword")}
        />
        <PasswordField
          label="Repeat the new password"
          autoComplete="new-password"
          error={errors.repeated?.message}
          {...form.register("repeated")}
        />
        <SubmitButton isPending={isSubmitting}>Change password</SubmitButton>
      </form>
    </DetailsCard>
  );
}

function SignOutEverywhere() {
  const [isOpen, setIsOpen] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const signOut = () => {
    setIsPending(true);
    platformSession
      .signOutEverywhere()
      .catch(notifyError)
      .finally(() => {
        setIsPending(false);
        setIsOpen(false);
      });
  };
  return (
    <DetailsCard title="Sessions">
      <p className="mb-4 text-sm text-muted-foreground">
        A session ends after 30 minutes without use, and at the latest 8 hours after sign-in.
      </p>
      <Button variant="outline" onClick={() => setIsOpen(true)}>
        Sign out everywhere
      </Button>
      <ConfirmDialog
        open={isOpen}
        title="Sign out everywhere?"
        confirmLabel="Sign out everywhere"
        isPending={isPending}
        onConfirm={signOut}
        onCancel={() => setIsOpen(false)}
      >
        This ends your session on every device, also on this one.
      </ConfirmDialog>
    </DetailsCard>
  );
}

export function PlatformAccountPage() {
  const state = usePlatformSession();
  useEffect(() => {
    document.title = "My account · Platform administration";
  }, []);
  if (state.status !== "signed-in") return null;
  const { name, email } = state.profile.administrator;

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">My account</h1>
      <DetailsCard title="Profile">
        <DetailsList>
          <Detail label="Name">{name}</Detail>
          <Detail label="Email">{email}</Detail>
          <Detail label="Role">Super Admin</Detail>
        </DetailsList>
      </DetailsCard>
      <ChangePassword />
      <SignOutEverywhere />
    </>
  );
}
