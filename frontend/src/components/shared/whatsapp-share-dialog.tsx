import { ClipboardPaste, Download, Loader2, Share2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Detail, DetailsList } from "@/components/shared/details";
import { FormError } from "@/components/shared/form-fields";
import { LoadingSkeleton } from "@/components/shared/states";
import { WhatsAppIcon } from "@/components/shared/whatsapp-icon";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { saveFile } from "@/lib/files";
import {
  canShareFile,
  copyText,
  displayNumber,
  openWhatsApp,
  shareFile,
  whatsAppLink,
  whatsAppNumber,
} from "@/lib/whatsapp";

/** What came of the last attempt. Nobody but the user knows whether a message was sent. */
type Outcome = "shared" | "cancelled" | "failed" | "opened" | "blocked";

const NOT_KNOWN = "Shop ERP cannot see whether the message was sent.";

export interface SharedDocument {
  file: File;
  /** For example "Sales bill (PDF)". */
  type: string;
  message: string;
}

export interface Recipient {
  name: string;
  phone: string | null;
}

/**
 * Shows who gets which file with which message, and lets the user share it. Nothing leaves without a click, and
 * WhatsApp itself asks again before it sends.
 *
 * @param document Undefined while it is made.
 * @param problem Why there is no document.
 * @param recipientNote What to do about a number that is missing or wrong. Only opening the chat needs one: in the share
 *   menu the user chooses the contact.
 * @param recipientFields To enter the recipient, if none is saved.
 */
export function WhatsAppShareDialog({
  title,
  document,
  recipient,
  problem,
  onRetry,
  recipientNote,
  recipientFields,
  onClose,
}: {
  title: string;
  document?: SharedDocument;
  recipient?: Recipient;
  problem?: string;
  onRetry?: () => void;
  recipientNote?: ReactNode;
  recipientFields?: ReactNode;
  onClose: () => void;
}) {
  const [outcome, setOutcome] = useState<Outcome>();
  const [isSharing, setIsSharing] = useState(false);
  /** The message that was last tried to copy. */
  const [copy, setCopy] = useState<{ message: string; isDone: boolean }>();
  const number = whatsAppNumber(recipient?.phone);
  const isReady = document !== undefined && recipient !== undefined && problem === undefined;
  const mayShareFile = isReady && canShareFile(document.file);
  const link = isReady && number ? whatsAppLink(number, document.message) : undefined;

  const share = async () => {
    if (!document || isSharing) return;
    setIsSharing(true);
    setOutcome(undefined);
    // WhatsApp may drop the message that comes with a file. Not awaited: the share menu must open in the click.
    const { file, message } = document;
    void copyText(message).then((isDone) => setCopy({ message, isDone }));
    const result = await shareFile(file, message);
    setOutcome(result);
    setIsSharing(false);
  };
  const copied = copy?.message === document?.message ? copy?.isDone : undefined;
  const downloadAndOpen = () => {
    if (!document || !link) return;
    saveFile(document.file);
    setOutcome(openWhatsApp(link) ? "opened" : "blocked");
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Check the recipient and the file. You send the message yourself.</DialogDescription>
        </DialogHeader>
        {problem !== undefined ? (
          <>
            <FormError message={problem} />
            {onRetry && (
              <Button variant="outline" size="sm" className="justify-self-start" onClick={onRetry}>
                Try again
              </Button>
            )}
          </>
        ) : !isReady ? (
          <LoadingSkeleton lines={4} label="Preparing the document" />
        ) : (
          <>
            {recipientFields ?? (
              <DetailsList>
                <Detail label="Recipient">{recipient.name}</Detail>
                <Detail label="Mobile number">
                  {number ? displayNumber(number) : (recipient.phone ?? "No mobile number")}
                </Detail>
              </DetailsList>
            )}
            {!number && recipientNote && (
              <div
                role={mayShareFile ? undefined : "alert"}
                className={mayShareFile ? "text-sm text-muted-foreground" : "text-sm text-destructive"}
              >
                {recipientNote}
              </div>
            )}
            <DetailsList>
              <Detail label="Document">{document.file.name}</Detail>
              <Detail label="Type">{document.type}</Detail>
              <Detail label="Message" wide>
                <span className="block rounded-md border bg-muted/40 p-3">{document.message}</span>
              </Detail>
            </DetailsList>
            {mayShareFile ? (
              <>
                <p className="text-sm text-muted-foreground">
                  “Share file and message” opens the share menu of this device. Choose WhatsApp there, and then{" "}
                  {number ? `the chat with ${displayNumber(number)}` : "the contact"}. If WhatsApp is not in the menu,
                  use “Download and open WhatsApp”, which needs a mobile number, and attach the file yourself.
                </p>
                <p
                  role="note"
                  className="flex gap-2 rounded-md border border-primary/40 bg-primary/5 p-3 text-sm font-medium"
                >
                  <ClipboardPaste className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                  <span aria-live="polite">
                    {copied === undefined
                      ? "Your message is copied when you share. If WhatsApp shows only the file, paste the message after choosing the contact."
                      : copied
                        ? "Message copied. If WhatsApp shows only the file, paste the message after choosing the contact."
                        : "The message could not be copied. If WhatsApp shows only the file, copy the message from here."}
                  </span>
                </p>
              </>
            ) : (
              number && (
                <p className="text-sm text-muted-foreground">
                  This browser cannot hand a file to WhatsApp. The file is downloaded and the chat opens with the
                  message. Attach the file there, and press send.
                </p>
              )
            )}
            <div role="status" className="text-sm font-medium empty:hidden">
              {outcome === "shared" && `The file was handed to the app that you chose. ${NOT_KNOWN}`}
              {outcome === "cancelled" && "Sharing was cancelled. You can try again."}
              {outcome === "failed" &&
                "This device could not share the file. Use “Download and open WhatsApp” instead, and attach the file in the chat."}
              {outcome === "opened" &&
                `WhatsApp opened. Attach ${document.file.name} from your downloads in the chat, and press send. ${NOT_KNOWN}`}
              {outcome === "blocked" && (
                <>
                  The file was downloaded, but the browser did not open WhatsApp.{" "}
                  <a href={link} target="_blank" rel="noopener noreferrer" className="underline">
                    Open the chat
                  </a>{" "}
                  and attach {document.file.name}.
                </>
              )}
            </div>
          </>
        )}
        <DialogFooter className="flex-wrap">
          <Button variant="outline" onClick={onClose}>
            {outcome === "shared" || outcome === "opened" ? "Done" : "Cancel"}
          </Button>
          <Button variant={mayShareFile ? "ghost" : "default"} disabled={!link || isSharing} onClick={downloadAndOpen}>
            <Download /> Download and open WhatsApp
          </Button>
          {mayShareFile && (
            <Button disabled={!isReady || isSharing} onClick={() => void share()}>
              {isSharing ? <Loader2 className="animate-spin" aria-hidden /> : <Share2 />} Share file and message
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Opens the dialog for one record of a list. */
export const WhatsAppRowButton = ({ name, onClick }: { name: string; onClick: () => void }) => (
  <Button
    variant="ghost"
    size="icon-sm"
    title="Share on WhatsApp"
    aria-label={`Share ${name} on WhatsApp`}
    onClick={onClick}
  >
    <WhatsAppIcon className="text-green-700 dark:text-green-500" />
  </Button>
);
