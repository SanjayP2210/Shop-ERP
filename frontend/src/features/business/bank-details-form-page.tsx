import { Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import * as z from "zod";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FormError, FormSection, TextField } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { describeError } from "@/lib/form-errors";
import { NO_VALUE } from "@/lib/format";
import { notifySaved } from "@/lib/notify";
import { bankAccountNumber, ifsc, optionalLine } from "@/lib/validation";
import {
  type BankDetails,
  type BankDetailsChanges,
  useBankDetails,
  useRemoveQrImage,
  useReplaceQrImage,
  useUpdateBankDetails,
} from "./api";
import { QrImage } from "./bank-details-card";
import { PROFILE } from "./paths";
import { useReviewedForm } from "./use-reviewed-form";

const schema = z.object({
  accountHolder: optionalLine(200),
  accountNumber: bankAccountNumber,
  ifsc,
  bankName: optionalLine(200),
  branch: optionalLine(200),
});

const LABELS = {
  accountHolder: "Account holder",
  accountNumber: "Account number",
  ifsc: "IFSC",
  bankName: "Bank",
  branch: "Branch",
} as const;

function BankDetailsForm({ details }: { details: BankDetails }) {
  const update = useUpdateBankDetails();
  const { form, submit, isPending, error, dialogs } = useReviewedForm({
    schema,
    initial: {
      accountHolder: details.accountHolder ?? "",
      accountNumber: details.accountNumber ?? "",
      ifsc: details.ifsc ?? "",
      bankName: details.bankName ?? "",
      branch: details.branch ?? "",
    },
    stored: details,
    describe: (changes: BankDetailsChanges) =>
      (Object.keys(changes) as (keyof typeof LABELS)[]).map((key) => ({
        label: LABELS[key],
        before: details[key] ?? NO_VALUE,
        after: changes[key] ?? NO_VALUE,
        note:
          key === "accountNumber" ? "Customers pay to this account. Compare it with your bank's papers." : undefined,
      })),
    save: update.mutateAsync,
    to: PROFILE,
  });
  const { register, formState } = form;
  const { errors } = formState;
  return (
    <>
      <FormPage submitLabel="Review changes" cancelTo={PROFILE} {...{ error, isPending }} onSubmit={submit}>
        <FormSection title="Bank account">
          <TextField label="Account holder" error={errors.accountHolder?.message} {...register("accountHolder")} />
          <TextField
            label="Account number"
            inputMode="numeric"
            hint="6 to 18 digits"
            error={errors.accountNumber?.message}
            {...register("accountNumber")}
          />
          <TextField
            label="IFSC"
            className="[&_input]:uppercase"
            hint="11 characters"
            error={errors.ifsc?.message}
            {...register("ifsc")}
          />
          <TextField label="Bank" error={errors.bankName?.message} {...register("bankName")} />
          <TextField label="Branch" error={errors.branch?.message} {...register("branch")} />
        </FormSection>
      </FormPage>
      {dialogs}
    </>
  );
}

/** As in backend/src/modules/tenants/qr-image.ts. */
const MAX_BYTES = 512 * 1024;
const TYPES = ["image/png", "image/jpeg"];

/** Saved at once, apart from the form. */
function QrImageSection({ hasQrImage }: { hasQrImage: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const replace = useReplaceQrImage();
  const remove = useRemoveQrImage();
  const [error, setError] = useState<string>();
  const [isRemoving, setIsRemoving] = useState(false);
  const isPending = replace.isPending || remove.isPending;

  const upload = (file: File | undefined) => {
    if (!file) return;
    if (!TYPES.includes(file.type) || file.size > MAX_BYTES) {
      return setError("Choose a PNG or JPEG image of at most 512 KB.");
    }
    setError(undefined);
    replace.mutate(file, { onSuccess: notifySaved, onError: (problem) => setError(describeError(problem)) });
  };

  return (
    <div className="mb-5">
      <FormSection
        title="Payment QR code"
        isGrid={false}
        description="A PNG or JPEG image of at most 512 KB. It is saved as soon as you choose it."
      >
        <div className="space-y-4">
          <FormError message={error} />
          {hasQrImage && <QrImage />}
          <input
            ref={input}
            type="file"
            accept={TYPES.join(",")}
            className="sr-only"
            tabIndex={-1}
            aria-label="Image of the payment QR code"
            onChange={(event) => {
              upload(event.target.files?.[0]);
              // The same file can be chosen again after a mistake.
              event.target.value = "";
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={isPending} onClick={() => input.current?.click()}>
              <Upload /> {hasQrImage ? "Replace image" : "Choose image"}
            </Button>
            {hasQrImage && (
              <Button type="button" variant="outline" disabled={isPending} onClick={() => setIsRemoving(true)}>
                <Trash2 /> Remove image
              </Button>
            )}
          </div>
        </div>
      </FormSection>
      <ConfirmDialog
        open={isRemoving}
        title="Remove the payment QR code?"
        confirmLabel="Remove image"
        isPending={remove.isPending}
        onCancel={() => setIsRemoving(false)}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: notifySaved,
            onError: (problem) => setError(describeError(problem)),
            onSettled: () => setIsRemoving(false),
          })
        }
      >
        It can be uploaded again at any time.
      </ConfirmDialog>
    </div>
  );
}

export function EditBankDetailsPage() {
  const { data: details, error, isFetchedAfterMount, refetch } = useBankDetails({ fresh: "once" });
  if (error && !details) return <ErrorState error={error} onRetry={() => void refetch()} />;
  // Not from the cache, or old values could be saved again.
  if (!details || !isFetchedAfterMount) return <LoadingSkeleton lines={6} />;
  return (
    <>
      <PageHeader
        crumb="Bank details"
        title="Edit bank details"
        description="Where customers pay the business to. This is not one of its accounts in Cash & Bank."
        parents={[{ label: "Business profile", to: PROFILE }]}
      />
      <QrImageSection hasQrImage={details.hasQrImage} />
      <BankDetailsForm details={details} />
    </>
  );
}
