import { vi } from "vitest";

export const readBytes = (file: Blob) =>
  new Promise<Uint8Array>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.readAsArrayBuffer(file);
  });

/** The texts of a PDF in the order in which they were drawn. Works because the bills are not compressed. */
export async function pdfTexts(file: Blob): Promise<string[]> {
  const raw = new TextDecoder("windows-1252").decode(await readBytes(file));
  return [...raw.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map(([, text = ""]) =>
    // Node.js reads this one character of the encoding wrongly.
    text.replace(/\\(.)/g, "$1").replaceAll("\x92", "’"),
  );
}

/** What the browser does with WhatsApp links. Remembers the links. */
export function catchLinks({ isBlocked = false } = {}) {
  const links: URL[] = [];
  vi.spyOn(window, "open").mockImplementation((link) => {
    links.push(new URL(String(link)));
    return isBlocked ? null : ({ opener: window } as unknown as Window);
  });
  return links;
}

/** A device with a share menu. Without this, jsdom is a browser that has none. */
export function catchShares(answer: () => Promise<void> = () => Promise.resolve()) {
  const shares: ShareData[] = [];
  vi.stubGlobal(
    "navigator",
    Object.assign(Object.create(navigator) as Navigator, {
      canShare: () => true,
      share: (data: ShareData) => {
        shares.push(data);
        return answer();
      },
    }),
  );
  return shares;
}
