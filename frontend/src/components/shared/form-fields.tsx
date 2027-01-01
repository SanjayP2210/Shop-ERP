import { CircleAlert, Loader2 } from "lucide-react";
import { type ComponentProps, type ReactNode, useId } from "react";
import { cn } from "cn";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SURFACE } from "./panel";

interface FieldTexts {
  label: string;
  error?: string;
  hint?: ReactNode;
  required?: boolean;
  className?: string;
}

/** Connects a label, a hint and an error with any control. */
export function FormField({
  label,
  error,
  hint,
  required,
  className,
  children,
}: FieldTexts & {
  children: (control: { id: string; "aria-invalid": boolean; "aria-describedby"?: string }) => ReactNode;
}) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id}>
        {label}
        {required && (
          <span aria-hidden className="text-destructive">
            *
          </span>
        )}
      </Label>
      {children({ id, "aria-invalid": Boolean(error), "aria-describedby": note ? `${id}-note` : undefined })}
      {note && (
        <p id={`${id}-note`} className={cn("text-xs", error ? "text-destructive" : "text-muted-foreground")}>
          {note}
        </p>
      )}
    </div>
  );
}

/** Used as `<TextField label="Name" error={errors.name?.message} {...register("name")} />`. */
export function TextField({
  label,
  error,
  hint,
  required,
  className,
  prefix,
  ...input
}: FieldTexts & Omit<ComponentProps<"input">, "prefix"> & { prefix?: string }) {
  return (
    <FormField {...{ label, error, hint, required, className }}>
      {(control) => (
        <div className="relative">
          {prefix && (
            <span aria-hidden className="absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground">
              {prefix}
            </span>
          )}
          <Input
            autoComplete="off"
            aria-required={required}
            {...input}
            {...control}
            className={cn("bg-card", prefix && "pl-7")}
          />
        </div>
      )}
    </FormField>
  );
}

/** A decimal as text. A number input would round, and change when the wheel turns. */
export function DecimalField(props: ComponentProps<typeof TextField>) {
  return <TextField inputMode="decimal" {...props} />;
}

export function TextAreaField({
  label,
  error,
  hint,
  required,
  className,
  ...input
}: FieldTexts & ComponentProps<"textarea">) {
  return (
    <FormField {...{ label, error, hint, required, className }}>
      {(control) => <Textarea aria-required={required} {...input} {...control} className="bg-card" />}
    </FormField>
  );
}

/** A date as `YYYY-MM-DD`, with the calendar of the browser. */
export function DateField(props: ComponentProps<typeof TextField>) {
  return <TextField type="date" min="1900-01-01" {...props} />;
}

/** What concerns the whole form, such as a problem with the connection. */
export function FormError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <Alert variant="destructive" role="alert">
      <CircleAlert />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

export function SubmitButton({
  isPending,
  disabled = false,
  children,
}: {
  isPending: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Button type="submit" disabled={isPending || disabled}>
      {isPending && <Loader2 className="animate-spin" aria-hidden />}
      {children}
    </Button>
  );
}

export function FormSection({
  title,
  description,
  isGrid = true,
  columns = 3,
  children,
}: {
  title: string;
  description?: ReactNode;
  /** Puts the fields in columns. */
  isGrid?: boolean;
  /** How many columns the grid has on a wide screen. */
  columns?: 3 | 4;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className={cn(SURFACE, "p-5")}>
      <h2 className="font-semibold">{title}</h2>
      {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      <div
        className={cn(
          "mt-4",
          isGrid && ["grid gap-4 sm:grid-cols-2", columns === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"],
        )}
      >
        {children}
      </div>
    </section>
  );
}
