import { Check, ChevronsUpDown, type LucideIcon, Plus } from "lucide-react";
import { type Ref, useEffect, useRef, useState } from "react";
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
  icon: Icon,
  triggerRef,
  keepFocus = false,
  onAdd,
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
  /** Before the text, to say what is searched for. */
  icon?: LucideIcon;
  triggerRef?: Ref<HTMLButtonElement>;
  /** Leaves the focus where the caller puts it after a choice, instead of returning it to the button. */
  keepFocus?: boolean;
  /** Offers to add a record that is missing, and calls back with the text that was searched for. */
  onAdd?: { label: string; onSelect: (text: string) => void };
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const isChosen = useRef(false);
  /** Enter was pressed before the options for the text were there, as a barcode scanner does. */
  const isWaiting = useRef(false);
  const text = search?.text ?? filter;
  const setText = search?.onChange ?? setFilter;
  const shown = search
    ? options
    : options.filter((option) => option.label.toLowerCase().includes(text.trim().toLowerCase()));
  const selected = options.find((option) => option.value === value)?.label ?? selectedLabel;

  const choose = (next: string, option?: Option) => {
    isChosen.current = true;
    onChange(next, option);
    setOpen(false);
    setText("");
  };

  useEffect(() => {
    if (message || !isWaiting.current) return;
    const timer = setTimeout(() => {
      isWaiting.current = false;
      // With several, the user has to look.
      const [only, another] = shown;
      if (only && !another) choose(only.value, only);
    });
    return () => clearTimeout(timer);
  });

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        isChosen.current = false;
        isWaiting.current = false;
        setOpen(next);
        if (!next) setText("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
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
          <span className="flex min-w-0 items-center gap-2">
            {Icon && <Icon className="text-muted-foreground" aria-hidden />}
            <span className="truncate">{selected ?? placeholder}</span>
          </span>
          <ChevronsUpDown className="opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-(--radix-popover-trigger-width) min-w-60 p-0"
        align="start"
        onCloseAutoFocus={(event) => keepFocus && isChosen.current && event.preventDefault()}
      >
        <Command
          shouldFilter={false}
          label={label}
          onKeyDown={({ key }) => {
            if (key === "Enter") isWaiting.current = message !== undefined && text.trim() !== "";
          }}
        >
          <CommandInput
            placeholder="Search…"
            value={text}
            onValueChange={(next) => {
              isWaiting.current = false;
              setText(next);
            }}
          />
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
                  <span className="min-w-0">
                    <span className="block truncate">{option.label}</span>
                    {option.detail && (
                      <span className="block truncate text-xs text-muted-foreground">{option.detail}</span>
                    )}
                  </span>
                </CommandItem>
              ))
            )}
            {!message && shown.length === 0 && (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">Nothing matches.</p>
            )}
          </CommandList>
          {onAdd && (
            // Outside the list, so that it stays in sight, and Enter chooses a match rather than this.
            <div className="border-t p-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full justify-start font-normal"
                // Enter here would otherwise choose the marked option of the list.
                onKeyDown={(event) => event.stopPropagation()}
                onClick={() => {
                  const entered = text.trim();
                  setOpen(false);
                  setText("");
                  onAdd.onSelect(entered);
                }}
              >
                <Plus /> {onAdd.label}
              </Button>
            </div>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  );
}
