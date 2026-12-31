import { cn } from "cn";
import logo from "@/assets/shopledgix-logo.png";

/** The logo with its line. The line is text and not part of the picture, or nobody could read it at this size. */
export function Brand({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <img src={logo} width={624} height={232} alt="ShopLedgix" className="h-auto w-40" />
      <p className="text-[0.8125rem] leading-tight text-muted-foreground">
        Sales, stock and accounts <strong className="font-semibold text-foreground">in one place</strong>
      </p>
    </div>
  );
}
