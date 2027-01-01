import { Eye, EyeOff } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "./form-fields";

/** Used like `TextField`. What is typed can be shown, because a long password is easy to mistype. */
export function PasswordField({
  label,
  error,
  hint,
  ...input
}: { label: string; error?: string; hint?: string; autoComplete: "current-password" | "new-password" } & Omit<
  ComponentProps<"input">,
  "type"
>) {
  const [isVisible, setIsVisible] = useState(false);
  return (
    <FormField {...{ label, error, hint }}>
      {(control) => (
        <div className="relative">
          <Input type={isVisible ? "text" : "password"} className="bg-card pr-10" {...input} {...control} />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="absolute top-0.5 right-0.5"
            aria-label={`${isVisible ? "Hide" : "Show"} ${label.toLowerCase()}`}
            onClick={() => setIsVisible(!isVisible)}
          >
            {isVisible ? <EyeOff /> : <Eye />}
          </Button>
        </div>
      )}
    </FormField>
  );
}
