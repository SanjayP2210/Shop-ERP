/** A text in which the words of a search are marked. */
export function Highlight({ text, words }: { text: string; words: readonly string[] }) {
  if (words.length === 0) return text;
  const pattern = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  // Every second part is one that was found.
  return text.split(new RegExp(`(${pattern})`, "gi")).map((part, index) =>
    index % 2 === 1 ? (
      <mark key={index} className="rounded-xs bg-primary/15 text-inherit">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}
