import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";

const DELAY = 300;

/** Searches when the user pauses typing. */
export function SearchInput({
  value,
  onSearch,
  label,
}: {
  value: string;
  onSearch: (value: string) => void;
  /** Says what the search looks at. */
  label: string;
}) {
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  const timer = useRef<number>(undefined);

  // The search was changed from outside, for example cleared or by the back button.
  if (value !== shown) {
    setShown(value);
    if (value !== text.trim()) setText(value);
  }
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const search = (next: string) => {
    window.clearTimeout(timer.current);
    onSearch(next.trim());
  };

  return (
    <form
      role="search"
      className="relative w-full sm:w-80"
      onSubmit={(event) => {
        event.preventDefault();
        search(text);
      }}
    >
      <Search
        className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-muted-foreground"
        aria-hidden
      />
      <Input
        type="search"
        aria-label={label}
        placeholder={label}
        maxLength={200}
        value={text}
        className="bg-card pl-9"
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => search(next), DELAY);
        }}
      />
    </form>
  );
}
