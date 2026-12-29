import { Check, ClipboardPaste, Copy, Download, FileText, Loader2, Share2, UserRound } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { FormError } from "@/components/shared/form-fields";
import { LoadingSkeleton } from "@/components/shared/states";
import { WhatsAppIcon } from "@/components/shared/whatsapp-icon";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { previewFile, saveFile } from "@/lib/files";
import {
  canShareFile,
  copyText,
  displayNumber,
  hasShareMenu,
  openWhatsApp,
  shareFile,
  whatsAppLink,
  whatsAppNumber,
} from "@/lib/whatsapp";

/** What came of the last attempt. Nobody but the user knows whether a message was sent, so no text may say so. */
type Outcome = "shared" | "cancelled" | "failed" | "opened" | "blocked";

export interface SharedDocument {
  file: File;
  message: string;
}

export interface Recipient {
  name: string;
  phone: string | null;
}

/**
 * Shows who gets which file with which message, and lets the user change the message and share it. Nothing leaves
 * without a click, and WhatsApp itself asks again before it sends.
 *
 * @param title Names the document for screen readers. Others see it in the name of the file.
 * @param document Undefined while it is made.
 * @param problem Why there is no document.
 * @param recipientNote Shown instead of a number that is missing or wrong. Only opening the chat needs one: in the share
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
  const [showsOtherWay, setShowsOtherWay] = useState(false);
  /** What the user made of the message. It is used once, and not saved. */
  const [edited, setEdited] = useState<string>();
  /** The message that was last tried to copy. */
  const [copy, setCopy] = useState<{ message: string; isDone: boolean }>();
  const messageId = useId();

  const message = edited ?? document?.message ?? "";
  const number = whatsAppNumber(recipient?.phone);
  const isReady = document !== undefined && recipient !== undefined && problem === undefined;
  const mayShareFile = document ? canShareFile(document.file) : hasShareMenu();
  const link = isReady && number ? whatsAppLink(number, message) : undefined;
  const copied = copy?.message === message ? copy.isDone : undefined;
  const isDone = outcome === "shared" || outcome === "opened";

  const copyMessage = async () => {
    const isDone = await copyText(message);
    setCopy({ message, isDone });
    return isDone;
  };
  const share = async () => {
    if (!document || isSharing) return;
    setIsSharing(true);
    setOutcome(undefined);
    // WhatsApp may drop the message that comes with a file. Not awaited: the share menu must open in the click.
    if (message.trim()) void copyMessage();
    const result = await shareFile(document.file, message);
    setOutcome(result);
    if (result === "failed") setShowsOtherWay(true);
    setIsSharing(false);
  };
  const downloadAndOpen = () => {
    if (!document || !link) return;
    saveFile(document.file);
    setOutcome(openWhatsApp(link) ? "opened" : "blocked");
  };

  const otherWay = (
    <p className="text-center text-xs text-muted-foreground">
      {number || !isReady
        ? "The file is downloaded and the chat opens. Attach the file there."
        : "This needs a mobile number, to open the chat."}
    </p>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-md">
        <DialogHeader className="border-b px-5 py-4 text-left">
          <DialogTitle className="flex items-center gap-2">
            <WhatsAppIcon className="size-5 text-green-700 dark:text-green-500" />
            <span aria-hidden>Share on WhatsApp</span>
            <span className="sr-only">{title}</span>
          </DialogTitle>
          <DialogDescription className="sr-only">
            Check the recipient, the file and the message. You send it yourself in WhatsApp.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {problem !== undefined ? (
            <>
              <FormError message={problem} />
              {onRetry && (
                <Button variant="outline" size="sm" onClick={onRetry}>
                  Try again
                </Button>
              )}
            </>
          ) : !isReady ? (
            <LoadingSkeleton lines={4} label="Preparing the document" />
          ) : (
            <>
              {recipientFields}
              <div className="divide-y rounded-md border text-sm">
                {!recipientFields && (
                  <div className="flex items-center gap-3 p-3">
                    <UserRound className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                    <div className="min-w-0">
                      <p className="font-medium break-words">{recipient.name}</p>
                      <div className="text-muted-foreground">{number ? displayNumber(number) : recipientNote}</div>
                    </div>
                  </div>
                )}
                <div className="flex items-center gap-3 p-3">
                  <FileText className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                  <p className="min-w-0 flex-1 font-medium break-words">{document.file.name}</p>
                  {/* A browser shows a PDF. It would only download other files. */}
                  {document.file.type === "application/pdf" && (
                    <Button variant="outline" size="sm" onClick={() => previewFile(document.file)}>
                      Preview
                    </Button>
                  )}
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor={messageId}>Message</Label>
                  <CopyButton isDisabled={!message.trim()} onCopy={copyMessage} />
                </div>
                <Textarea
                  id={messageId}
                  rows={5}
                  maxLength={1000}
                  className="max-h-56 bg-card"
                  value={message}
                  onChange={(event) => setEdited(event.target.value)}
                />
              </div>
              {mayShareFile && message.trim() && (
                <p role="note" className="flex gap-2 rounded-md bg-primary/10 px-3 py-2 text-sm font-medium">
                  <ClipboardPaste className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                  <span aria-live="polite">
                    {copied === undefined
                      ? "Message is copied when you share. Paste it if WhatsApp leaves it out."
                      : copied
                        ? "Message copied. Paste it if WhatsApp leaves it out."
                        : "The message could not be copied. Copy it from here if WhatsApp leaves it out."}
                  </span>
                </p>
              )}
            </>
          )}
        </div>
        <div className="space-y-2 border-t px-5 py-4">
          <div role="status" className="text-sm empty:hidden">
            {outcome === "shared" && "Handed to the app that you chose."}
            {outcome === "cancelled" && "Sharing was cancelled."}
            {outcome === "failed" && "This device could not share the file. Download it instead."}
            {outcome === "opened" && `WhatsApp opened. Attach ${document?.file.name} from your downloads.`}
            {outcome === "blocked" && (
              <>
                The file was downloaded, but the browser did not open WhatsApp.{" "}
                <a href={link} target="_blank" rel="noopener noreferrer" className="font-medium underline">
                  Open the chat
                </a>
              </>
            )}
          </div>
          <div className="flex gap-2">
            {isDone && (
              <Button variant="outline" size="lg" onClick={onClose}>
                Done
              </Button>
            )}
            {mayShareFile ? (
              <Button size="lg" className="flex-1" disabled={!isReady || isSharing} onClick={() => void share()}>
                {isSharing ? <Loader2 className="animate-spin" aria-hidden /> : <Share2 />}
                {outcome === "shared" ? "Share again" : "Share on WhatsApp"}
              </Button>
            ) : (
              <Button size="lg" className="flex-1" disabled={!link} onClick={downloadAndOpen}>
                <Download /> Download and open WhatsApp
              </Button>
            )}
          </div>
          {!mayShareFile
            ? otherWay
            : isReady && (
                <>
                  <Button
                    variant="link"
                    size="sm"
                    className="w-full text-muted-foreground"
                    aria-expanded={showsOtherWay}
                    onClick={() => setShowsOtherWay(!showsOtherWay)}
                  >
                    WhatsApp not in the list?
                  </Button>
                  {showsOtherWay && (
                    <>
                      <Button
                        variant="outline"
                        className="w-full"
                        disabled={!link || isSharing}
                        onClick={downloadAndOpen}
                      >
                        <Download /> Download and open WhatsApp
                      </Button>
                      {otherWay}
                    </>
                  )}
                </>
              )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Says for a moment that it copied. */
function CopyButton({ isDisabled, onCopy }: { isDisabled: boolean; onCopy: () => Promise<boolean> }) {
  const [isCopied, setIsCopied] = useState(false);
  useEffect(() => {
    if (!isCopied) return;
    const timer = setTimeout(() => setIsCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [isCopied]);
  return (
    <Button variant="ghost" size="sm" disabled={isDisabled} onClick={() => void onCopy().then(setIsCopied)}>
      {isCopied ? <Check /> : <Copy />} {isCopied ? "Copied" : "Copy"}
    </Button>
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
