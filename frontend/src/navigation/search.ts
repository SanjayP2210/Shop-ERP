import type { NavigationPage } from "./pages";

/** The words of a search. Marks like the slash of a bill number stay part of a word. */
export const wordsOf = (text: string): string[] => text.toLowerCase().split(/\s+/).filter(Boolean);

/** How well a page fits: by the start of its name, by its name, or only by other words for it. 0 if it does not. */
function fit({ label, keywords = "", about }: NavigationPage, group: string | undefined, words: readonly string[]) {
  const name = label.toLowerCase();
  if (name.startsWith(words.join(" "))) return 3;
  if (words.every((word) => name.includes(word))) return 2;
  const everything = `${name} ${group ?? ""} ${keywords} ${about}`.toLowerCase();
  return words.every((word) => everything.includes(word)) ? 1 : 0;
}

export interface Match<Page> {
  page: Page;
  score: number;
}

/** The pages that fit every word of a search, the best first. */
export function findPages<Page extends NavigationPage>(
  pages: readonly Page[],
  text: string,
  groupOf: (page: Page) => string | undefined = () => undefined,
): Match<Page>[] {
  const words = wordsOf(text);
  if (words.length === 0) return [];
  return pages
    .map((page) => ({ page, score: fit(page, groupOf(page), words) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score);
}
