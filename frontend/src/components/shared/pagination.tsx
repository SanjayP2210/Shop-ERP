import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { formatCount } from "@/lib/format";
import { PAGE_SIZES } from "@/lib/use-list-params";
import { SimpleSelect } from "./simple-select";

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number, replace?: boolean) => void;
  onPageSize: (size: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  // The last record of the last page may have left the list, or the link may be old.
  useEffect(() => {
    if (page > pages) onPage(pages, true);
  }, [page, pages, onPage]);

  if (total === 0) return null;
  const first = (page - 1) * pageSize + 1;
  return (
    <nav
      aria-label="Pages"
      className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm text-muted-foreground"
    >
      <p aria-live="polite">
        {formatCount(Math.min(first, total))} to {formatCount(Math.min(first + pageSize - 1, total))} of{" "}
        {formatCount(total)}
      </p>
      <div className="flex items-center gap-2">
        <SimpleSelect
          label="Rows per page"
          value={String(pageSize)}
          onChange={(value) => onPageSize(Number(value))}
          options={PAGE_SIZES.map((size) => ({ value: String(size), label: `${size} per page` }))}
          size="sm"
        />
        <span className="hidden sm:inline">
          Page {formatCount(page)} of {formatCount(pages)}
        </span>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Previous page"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        >
          <ChevronLeft />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Next page"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
    </nav>
  );
}
