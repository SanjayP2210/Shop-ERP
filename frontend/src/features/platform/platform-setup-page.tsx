import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useLocation, useNavigate } from "react-router";
import * as z from "zod";
import { FormError } from "@/components/shared/form-fields";
import { PasswordField } from "@/components/shared/password-field";
import { Button } from "@/components/ui/button";
import { showServerErrors } from "@/lib/form-errors";
import { NEW_PASSWORD_HINT, NOT_REPEATED, isRepeated, newPasswordFields } from "./new-password";
import { PlatformCard } from "./platform-card";
import { completeSetup } from "./platform-session";

const schema = z.object(newPasswordFields).refine(isRepeated, NOT_REPEATED);

/** Opened by the link of a server command. The secret is behind the `#`, which the browser sends to no server. */
export function PlatformSetupPage() {
  const { hash, pathname } = useLocation();
  const navigate = useNavigate();
  const [token, setToken] = useState("");
  // Also a newer link, opened in the same tab: only the part behind the `#` differs, so the page is not loaded again.
  if (hash && hash.slice(1) !== token) setToken(hash.slice(1));

  // Not left in the address bar or the history, where somebody else could find it.
  useEffect(() => {
    if (hash) void navigate(pathname, { replace: true });
  }, [hash, pathname, navigate]);

  if (!token) {
    return (
      <PlatformCard title="Set your password" description="This page needs the whole link that you were given.">
        <p role="alert" className="text-sm">
          Open the link again. If it was used already, or is older than 30 minutes, ask for a new one.
        </p>
      </PlatformCard>
    );
  }

  return (
    <PlatformCard title="Set your password" description="Choose the password for administering the platform.">
      <SetupForm key={token} token={token} />
    </PlatformCard>
  );
}

function SetupForm({ token }: { token: string }) {
  const navigate = useNavigate();
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { newPassword: "", repeated: "" } });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async ({ newPassword }) => {
    try {
      await completeSetup(token, newPassword);
      void navigate("/platform/login", { replace: true, state: { isSetUp: true } });
    } catch (error) {
      showServerErrors(form, error);
    }
  });

  return (
    <form noValidate className="space-y-4" onSubmit={(event) => void submit(event)}>
      <FormError message={errors.root?.server?.message} />
      <PasswordField
        label="New password"
        autoComplete="new-password"
        autoFocus
        hint={NEW_PASSWORD_HINT}
        error={errors.newPassword?.message}
        {...form.register("newPassword")}
      />
      <PasswordField
        label="Repeat the password"
        autoComplete="new-password"
        error={errors.repeated?.message}
        {...form.register("repeated")}
      />
      <Button type="submit" className="w-full" disabled={isSubmitting}>
        {isSubmitting && <Loader2 className="animate-spin" aria-hidden />}
        Set password
      </Button>
    </form>
  );
}
