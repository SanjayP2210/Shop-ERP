import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { useForm } from "react-hook-form";
import { Navigate, useLocation } from "react-router";
import * as z from "zod";
import { FormError, TextField } from "@/components/shared/form-fields";
import { PasswordField } from "@/components/shared/password-field";
import { Button } from "@/components/ui/button";
import { showServerErrors } from "@/lib/form-errors";
import { PlatformCard } from "./platform-card";
import { platformSession, usePlatformSession } from "./platform-session";

const schema = z.object({
  email: z.email("Enter your email address"),
  // Passwords are sent exactly as typed.
  password: z.string().min(1, "Enter your password").max(128, "A password has at most 128 characters"),
});

export function PlatformLoginPage() {
  const state = usePlatformSession();
  const location = useLocation() as { state: { isSetUp?: boolean } | null };
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { email: "", password: "" } });
  const { errors, isSubmitting } = form.formState;

  if (state.status === "signed-in") return <Navigate to="/platform" replace />;

  const submit = form.handleSubmit(async ({ email, password }) => {
    try {
      await platformSession.signIn(email, password);
    } catch (error) {
      form.resetField("password");
      showServerErrors(form, error);
    }
  });

  return (
    <PlatformCard title="Sign in" description="For the people who run this platform. Shops sign in on their own page.">
      <form noValidate className="space-y-4" onSubmit={(event) => void submit(event)}>
        {!errors.root && location.state?.isSetUp && (
          <p role="status" className="rounded-md bg-success-muted px-3 py-2 text-sm text-success">
            Your password is set. Sign in with it now.
          </p>
        )}
        {!errors.root && state.status === "signed-out" && state.reason === "expired" && (
          <p role="status" className="rounded-md bg-warning-muted px-3 py-2 text-sm text-warning">
            Your session has ended. Sign in again to continue.
          </p>
        )}
        <FormError message={errors.root?.server?.message} />
        <TextField
          label="Email"
          type="email"
          autoComplete="username"
          autoFocus
          error={errors.email?.message}
          {...form.register("email")}
        />
        <PasswordField
          label="Password"
          autoComplete="current-password"
          error={errors.password?.message}
          {...form.register("password")}
        />
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting && <Loader2 className="animate-spin" aria-hidden />}
          Sign in
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          Forgot your password? Ask the person who runs the server for a new link.
        </p>
      </form>
    </PlatformCard>
  );
}
