/** Indian mobile numbers have ten digits and start with 6 to 9. */
const INDIAN_MOBILE = /^[6-9]\d{9}$/;
const INDIA = "91";

/**
 * A phone number as WhatsApp takes it: with the country code, and only digits. A number without a country code is
 * taken as an Indian mobile number. Undefined if it is neither, for example a landline.
 */
export function whatsAppNumber(phone: string | null | undefined): string | undefined {
  const compact = (phone ?? "").replace(/[\s().-]/g, "");
  if (!/^\+?\d+$/.test(compact)) return undefined;
  const international = /^(?:\+|00)(.*)$/.exec(compact)?.[1];
  if (international !== undefined) {
    if (international.startsWith(INDIA)) {
      return INDIAN_MOBILE.test(international.slice(2)) ? international : undefined;
    }
    // As in E.164. No country code starts with 0.
    return /^[1-9]\d{7,14}$/.test(international) ? international : undefined;
  }
  // After a 0, only 9 is certain to be a mobile number: 079 and 080 are the landlines of whole cities.
  const local = /^(?:(?:91)?([6-9]\d{9})|0(9\d{9}))$/.exec(compact)?.slice(1).find(Boolean);
  return local && INDIA + local;
}

export const displayNumber = (number: string) =>
  number.startsWith(INDIA) ? `+91 ${number.slice(2, 7)} ${number.slice(7)}` : `+${number}`;

/** Opens a chat with the message typed in, but not sent. It cannot carry a file. */
export const whatsAppLink = (number: string, message: string) =>
  `https://wa.me/${number}?text=${encodeURIComponent(message)}`;

/** Must run in a click, or the browser blocks it. False if it did. */
export function openWhatsApp(link: string): boolean {
  // With "noopener" the browser would not say whether it opened anything.
  const opened = window.open(link, "_blank");
  if (!opened) return false;
  opened.opener = null;
  return true;
}

export const hasShareMenu = (): boolean =>
  typeof navigator.share === "function" && typeof navigator.canShare === "function";

/** Whether this browser says that it can hand such a file to other apps. Many on computers cannot. */
export const canShareFile = (file: File): boolean => hasShareMenu() && navigator.canShare({ files: [file] });

/** False if the browser does not allow it. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Hands the file to the share menu of the device, where the user chooses WhatsApp and the chat. "shared" means that an
 * app took it, and not that it was sent.
 */
export async function shareFile(file: File, message: string): Promise<"shared" | "cancelled" | "failed"> {
  try {
    await navigator.share({ files: [file], text: message });
    return "shared";
  } catch (error) {
    // A browser can still refuse a kind of file that it said it could share.
    return error instanceof DOMException && error.name === "AbortError" ? "cancelled" : "failed";
  }
}
