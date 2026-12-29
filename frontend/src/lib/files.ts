/** A name that every system can save: numbers of documents contain slashes. */
export const safeFileName = (name: string, extension: string) =>
  `${name.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^[-.]+|[-.]+$/g, "") || "document"}.${extension}`;

/** Shows a file in a new tab. Must run in a click. Some phones download it instead. */
export function previewFile(file: File): void {
  const url = URL.createObjectURL(file);
  window.open(url, "_blank");
  // Long enough for a slow phone to load it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Lets the browser save a file. Nothing is sent. */
export function saveFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  // Some browsers read the file only after the click.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
