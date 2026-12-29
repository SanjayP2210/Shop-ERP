import { useState } from "react";
import { TextField } from "@/components/shared/form-fields";
import { WhatsAppIcon } from "@/components/shared/whatsapp-icon";
import { type SharedDocument, WhatsAppShareDialog } from "@/components/shared/whatsapp-share-dialog";
import { Button } from "@/components/ui/button";
import { whatsAppNumber } from "@/lib/whatsapp";

/**
 * Shares the export of a report, for example with the accountant. The business has no saved contact for that, so the
 * number is entered each time and kept nowhere.
 *
 * @param prepare Makes the file once, when the button is pressed. It stays the same while the dialog is open.
 */
export function ShareExportButton({ title, prepare }: { title: string; prepare: () => SharedDocument }) {
  const [document, setDocument] = useState<SharedDocument>();
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setDocument(prepare())}>
        <WhatsAppIcon className="text-green-700 dark:text-green-500" /> WhatsApp
      </Button>
      {document && <ShareExportDialog {...{ title, document }} onClose={() => setDocument(undefined)} />}
    </>
  );
}

export function ShareExportDialog({
  title,
  document,
  onClose,
}: {
  title: string;
  document: SharedDocument;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const isWrong = phone.trim() !== "" && !whatsAppNumber(phone);
  const greeting = name.trim() || "Sir/Madam";
  return (
    <WhatsAppShareDialog
      title={title}
      document={{ ...document, message: `Dear ${greeting},\n\n${document.message}` }}
      recipient={{ name: greeting, phone }}
      recipientFields={
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Recipient name"
            placeholder="For example your CA"
            maxLength={200}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <TextField
            label="Mobile number"
            type="tel"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            error={isWrong ? "Enter an Indian mobile number, or a number with + and its country code" : undefined}
            hint="Only needed for “Download and open WhatsApp”. Not saved"
          />
        </div>
      }
      onClose={onClose}
    />
  );
}
