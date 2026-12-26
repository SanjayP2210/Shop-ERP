import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Navigate, useLocation } from "react-router";
import * as z from "zod";
import { FormError, FormField, TextField } from "@/components/shared/form-fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { showServerErrors } from "@/lib/form-errors";
import { session, useSession } from "@/lib/session";
import { AuthCard } from "./auth-card";
import { returnTo } from "./return-to";

const schema = z.object({
  identifier: z.string().trim().min(1, "Enter your email address or mobile number").max(254),
  // Passwords are sent exactly as typed.
  password: z.string().min(1, "Enter your password").max(128, "A password has at most 128 characters"),
});

export function LoginPage() {
  const state = useSession();
  const location = useLocation();
  const [isVisible, setIsVisible] = useState(false);
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { identifier: "", password: "" } });
  const { errors, isSubmitting } = form.formState;

  useEffect(() => {
    document.title = "Sign in · Shop ERP";
  }, []);

  if (state.status === "signed-in") return <Navigate to={returnTo(location.state)} replace />;

  const submit = form.handleSubmit(async ({ identifier, password }) => {
    try {
      await session.signIn(identifier, password);
    } catch (error) {
      form.resetField("password");
      showServerErrors(form, error);
    }
  });

  return (
    <AuthCard title="Sign in" description="Use the account that the owner of your business gave you.">
      <form noValidate className="space-y-4" onSubmit={(event) => void submit(event)}>
        {state.status === "signed-out" && state.reason === "expired" && !errors.root && (
          <p role="status" className="rounded-md bg-warning-muted px-3 py-2 text-sm text-warning">
            Your session has ended. Sign in again to continue.
          </p>
        )}
        <FormError message={errors.root?.server?.message} />
        <TextField
          label="Email or mobile number"
          autoComplete="username"
          autoFocus
          error={errors.identifier?.message}
          {...form.register("identifier")}
        />
        <FormField label="Password" error={errors.password?.message}>
          {(control) => (
            <div className="relative">
              <Input
                type={isVisible ? "text" : "password"}
                autoComplete="current-password"
                className="pr-10"
                {...form.register("password")}
                {...control}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="absolute top-0.5 right-0.5"
                aria-label={isVisible ? "Hide password" : "Show password"}
                onClick={() => setIsVisible(!isVisible)}
              >
                {isVisible ? <EyeOff /> : <Eye />}
              </Button>
            </div>
          )}
        </FormField>
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting && <Loader2 className="animate-spin" aria-hidden />}
          Sign in
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          Forgot your password? Ask the owner of your business.
        </p>
      </form>
    </AuthCard>
  );
}
