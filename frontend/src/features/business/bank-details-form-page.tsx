import { Save, Trash2, Upload } from "lucide-react";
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
import { readImage } from "@/lib/image";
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
import { QR_IMAGE_STYLE, QrImage } from "./bank-details-card";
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
  bankName: "Bank name",
  accountHolder: "Account holder name",
  accountNumber: "Account number",
  ifsc: "IFSC code",
  branch: "Branch name",
} as const;

function BankDetailsForm({ details, hasUnsavedImage }: { details: BankDetails; hasUnsavedImage: boolean }) {
  const [isImageForgotten, setIsImageForgotten] = useState(false);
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
    hasOtherChanges: hasUnsavedImage,
  });
  const { register, formState } = form;
  const { errors } = formState;
  const problem = isImageForgotten && hasUnsavedImage ? "Save or discard the new QR code first." : error;
  return (
    <>
      <FormPage
        submitLabel="Review changes"
        cancelTo={PROFILE}
        error={problem}
        isPending={isPending}
        // Saving leaves the page, and the image would be lost without a word.
        onSubmit={() => (hasUnsavedImage ? setIsImageForgotten(true) : submit())}
      >
        <FormSection title="Bank account">
          <TextField label="Bank name" error={errors.bankName?.message} {...register("bankName")} />
          <TextField label="Account holder name" error={errors.accountHolder?.message} {...register("accountHolder")} />
          <TextField
            label="Account number"
            inputMode="numeric"
            hint="6 to 18 digits"
            error={errors.accountNumber?.message}
            {...register("accountNumber")}
          />
          <TextField
            label="IFSC code"
            className="[&_input]:uppercase"
            hint="11 characters"
            error={errors.ifsc?.message}
            {...register("ifsc")}
          />
          <TextField label="Branch name" error={errors.branch?.message} {...register("branch")} />
        </FormSection>
      </FormPage>
      {dialogs}
    </>
  );
}

/** As in backend/src/modules/tenants/qr-image.ts. */
const MAX_BYTES = 512 * 1024;
const TYPES = ["image/png", "image/jpeg"];
const MAX_SIDE = 4000;
const MAX_PIXELS = 5_000_000;
const REFUSED = "Choose a PNG or JPEG image of at most 512 KB.";
const DAMAGED = "This image is damaged or incomplete. Save or download it again.";
const TOO_MANY_PIXELS = "This image has too many pixels. Cut out the QR code, or make the image smaller.";

export interface ChosenImage {
  file: File;
  address: string;
}

/** Saved with a button of its own, apart from the form. */
function QrImageSection({
  hasQrImage,
  chosen,
  onChoose,
}: {
  hasQrImage: boolean;
  /** Shown, but not saved yet. */
  chosen: ChosenImage | undefined;
  onChoose: (image: ChosenImage | undefined) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  /** Reading a file takes a moment, in which another one may be chosen. */
  const latest = useRef<File>(undefined);
  const replace = useReplaceQrImage();
  const remove = useRemoveQrImage();
  const [error, setError] = useState<string>();
  const [isRemoving, setIsRemoving] = useState(false);
  const isPending = replace.isPending || remove.isPending;

  const refuse = (why: string) => {
    onChoose(undefined);
    setError(why);
  };
  const choose = async (file: File | undefined) => {
    if (!file) return;
    latest.current = file;
    if (!TYPES.includes(file.type) || file.size === 0 || file.size > MAX_BYTES) return refuse(REFUSED);
    try {
      const { address, width, height } = await readImage(file);
      if (latest.current !== file) return;
      if (Math.max(width, height) > MAX_SIDE || width * height > MAX_PIXELS) return refuse(TOO_MANY_PIXELS);
      onChoose({ file, address });
      setError(undefined);
    } catch {
      if (latest.current === file) refuse(DAMAGED);
    }
  };
  const save = ({ file }: ChosenImage) =>
    replace.mutate(file, {
      onSuccess: (saved) => {
        notifySaved(saved);
        setError(undefined);
        onChoose(undefined);
      },
      onError: (problem) => setError(describeError(problem)),
    });

  return (
    <div className="mb-5">
      <FormSection
        title="Payment QR code"
        isGrid={false}
        description="A PNG or JPEG image of at most 512 KB. New invoices show it, and earlier ones keep the one they had."
      >
        <div className="space-y-4">
          <FormError message={error} />
          {chosen ? (
            <figure className="space-y-2">
              <img src={chosen.address} alt="New payment QR code" className={QR_IMAGE_STYLE} />
              <figcaption className="text-sm text-muted-foreground">
                Not saved yet. Scan it with a payment app to check that it is the right one.
              </figcaption>
            </figure>
          ) : (
            hasQrImage && <QrImage />
          )}
          <input
            ref={input}
            type="file"
            accept={TYPES.join(",")}
            className="sr-only"
            tabIndex={-1}
            aria-label="Image of the payment QR code"
            onChange={(event) => {
              void choose(event.target.files?.[0]);
              // The same file can be chosen again after a mistake.
              event.target.value = "";
            }}
          />
          <div className="flex flex-wrap gap-2">
            {chosen ? (
              <>
                <Button type="button" disabled={isPending} onClick={() => save(chosen)}>
                  <Save /> Save image
                </Button>
                <Button type="button" variant="outline" disabled={isPending} onClick={() => onChoose(undefined)}>
                  Discard
                </Button>
              </>
            ) : (
              <>
                <Button type="button" variant="outline" disabled={isPending} onClick={() => input.current?.click()}>
                  <Upload /> {hasQrImage ? "Replace image" : "Choose image"}
                </Button>
                {hasQrImage && (
                  <Button type="button" variant="outline" disabled={isPending} onClick={() => setIsRemoving(true)}>
                    <Trash2 /> Remove image
                  </Button>
                )}
              </>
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
        New invoices no longer show it. Invoices that are already confirmed keep it.
      </ConfirmDialog>
    </div>
  );
}

export function EditBankDetailsPage() {
  const { data: details, error, isFetchedAfterMount, refetch } = useBankDetails({ fresh: "once" });
  const [chosen, setChosen] = useState<ChosenImage>();
  if (error && !details) return <ErrorState error={error} onRetry={() => void refetch()} />;
  // Not from the cache, or old values could be saved again.
  if (!details || !isFetchedAfterMount) return <LoadingSkeleton lines={6} />;
  return (
    <>
      <PageHeader
        crumb="Bank details"
        title="Edit bank details"
        description="Where customers pay the business to. New invoices show it. This is not one of the accounts in Cash & Bank."
        parents={[{ label: "Business profile", to: PROFILE }]}
      />
      <QrImageSection hasQrImage={details.hasQrImage} chosen={chosen} onChoose={setChosen} />
      <BankDetailsForm details={details} hasUnsavedImage={chosen !== undefined} />
    </>
  );
}
