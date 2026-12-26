import { Check, ChevronsUpDown } from "lucide-react";
import { useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Command, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Option } from "./options";

/** A select for long lists, with a search. */
export function Combobox({
  id,
  label,
  value,
  selectedLabel,
  onChange,
  options,
  placeholder = "Choose…",
  noneLabel,
  search,
  message,
  disabled,
  className,
  ...aria
}: {
  id?: string;
  label: string;
  value: string;
  /** For a value that may be missing from the options. */
  selectedLabel?: string;
  onChange: (value: string, option?: Option) => void;
  options: readonly Option[];
  placeholder?: string;
  /** Offers to choose nothing, under this name. */
  noneLabel?: string;
  /** If the options are searched by the server. Otherwise they are filtered here. */
  search?: { text: string; onChange: (text: string) => void };
  /** Instead of the options, for example while they load. */
  message?: string;
  disabled?: boolean;
  className?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const text = search?.text ?? filter;
  const setText = search?.onChange ?? setFilter;
  const shown = search
    ? options
    : options.filter((option) => option.label.toLowerCase().includes(text.trim().toLowerCase()));
  const selected = options.find((option) => option.value === value)?.label ?? selectedLabel;

  const choose = (next: string, option?: Option) => {
    onChange(next, option);
    setOpen(false);
    setText("");
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setText("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          disabled={disabled}
          aria-expanded={open}
          aria-label={selected ? `${label}: ${selected}` : label}
          className={cn("w-full justify-between bg-card font-normal", !selected && "text-muted-foreground", className)}
          {...aria}
        >
          <span className="truncate">{selected ?? placeholder}</span>
          <ChevronsUpDown className="opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-60 p-0" align="start">
        <Command shouldFilter={false} label={label}>
          <CommandInput placeholder="Search…" value={text} onValueChange={setText} />
          <CommandList>
            {noneLabel && !text && (
              <CommandItem value="none" onSelect={() => choose("")}>
                <Check className={cn(value && "invisible")} />
                {noneLabel}
              </CommandItem>
            )}
            {message ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">{message}</p>
            ) : (
              shown.map((option) => (
                <CommandItem key={option.value} value={option.value} onSelect={() => choose(option.value, option)}>
                  <Check className={cn(option.value !== value && "invisible")} />
                  <span className="truncate">{option.label}</span>
                </CommandItem>
              ))
            )}
            {!message && shown.length === 0 && (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">Nothing matches.</p>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
