import {
  ChartColumn,
  Download,
  Mail,
  MessageCircle,
  Moon,
  Package,
  Pause,
  Play,
  ShoppingCart,
  Sun,
  Truck,
  Wallet,
} from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { Brand } from "@/components/shared/brand";
import { CONTENT, LANGUAGES, type Language, guideFile } from "./guide-content";
import { useSupportContact } from "./support-contact";

const LANGUAGE_KEY = "shopledgix.guide-language";
const THEME_KEY = "shopledgix.sign-in-theme";
const PAUSE_KEY = "shopledgix.sign-in-paused";

/** The route of the goods in a box of 760 by 560, and where each step stands on it. One for each step. */
const ROUTE = "M115 90 C 210 -40, 300 -40, 390 70 S 560 220, 600 260 S 420 480, 340 410 S 180 320, 125 410";
const STOPS = [
  { Icon: Truck, x: 115, y: 90, at: 0 },
  { Icon: Package, x: 390, y: 70, at: 0.28 },
  { Icon: ShoppingCart, x: 620, y: 260, at: 0.52 },
  { Icon: Wallet, x: 350, y: 410, at: 0.78 },
  { Icon: ChartColumn, x: 125, y: 410, at: 0.97 },
];
/** Seconds that the dot takes for the whole route. --animate-ping-stop lasts as long. */
const ROUTE_SECONDS = 10;

const BLOBS = [
  // Lower in the dark theme, where the blue of the logo cannot be read on it.
  "-top-32 -left-20 size-128 bg-teal-400 dark:top-56",
  "-right-16 -bottom-24 size-112 bg-indigo-500 [animation-delay:-5s]",
  "-bottom-40 left-1/3 size-80 bg-sky-500 [animation-delay:-9s]",
];

const ROUND = "flex size-11 items-center justify-center rounded-full border border-slate-400 dark:border-white/40";
const LINK = "inline-flex min-h-11 items-center gap-2 font-semibold underline-offset-4 hover:underline";

/** The sign-in form beside the journey of the goods, in a light or a dark theme. */
export function LoginScene({ title, children }: { title: string; children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(() => (localStorage.getItem(LANGUAGE_KEY) === "gu" ? "gu" : "en"));
  const [isDark, setIsDark] = useState(() => localStorage.getItem(THEME_KEY) === "dark");
  // It moves also where the system asks for less motion, as the owner of the product wants it. Hence the pause button.
  const [isPaused, setIsPaused] = useState(() => localStorage.getItem(PAUSE_KEY) === "yes");
  const route = useRef<SVGSVGElement>(null);
  const support = useSupportContact();
  const text = CONTENT[language];
  const whatsapp = support?.whatsapp.replace(/\D/g, "");
  const playState: CSSProperties = { animationPlayState: isPaused ? "paused" : "running" };

  // The dot is animated by SVG, which CSS cannot pause.
  useEffect(() => {
    if (isPaused) route.current?.pauseAnimations?.();
    else route.current?.unpauseAnimations?.();
  }, [isPaused]);

  const choose = (next: Language) => {
    localStorage.setItem(LANGUAGE_KEY, next);
    setLanguage(next);
  };
  const toggleTheme = () => {
    localStorage.setItem(THEME_KEY, isDark ? "light" : "dark");
    setIsDark(!isDark);
  };

  return (
    <div className={cn(isDark && "dark")}>
      <main className="relative isolate flex min-h-dvh flex-col overflow-hidden bg-background px-4 py-6 text-foreground sm:px-10">
        <div aria-hidden className="absolute inset-0 -z-10">
          {BLOBS.map((blob) => (
            <div
              key={blob}
              className={cn("absolute animate-drift rounded-full opacity-25 blur-3xl dark:opacity-50", blob)}
              style={playState}
            />
          ))}
        </div>

        <header className="mx-auto flex w-full max-w-6xl items-start justify-between gap-4">
          <Brand className="items-start" />
          <button
            type="button"
            aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
            onClick={toggleTheme}
            className={ROUND}
          >
            {isDark ? <Sun className="size-5" aria-hidden /> : <Moon className="size-5" aria-hidden />}
          </button>
        </header>

        <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center gap-10 py-8 lg:flex-row lg:justify-between lg:py-5">
          <div className="w-full max-w-md lg:order-2">
            <div className="rounded-3xl border bg-card p-6 text-card-foreground shadow-2xl sm:p-10">
              <h1 className="mb-6 text-center text-3xl font-semibold tracking-tight">{title}</h1>
              {children}
              <a
                href={guideFile(language)}
                download
                lang={language}
                className={cn(LINK, "mt-2 text-sm text-teal-700 dark:text-teal-300")}
              >
                <Download className="size-4" aria-hidden />
                {text.guide}
              </a>
            </div>
            {(support?.email || whatsapp) && (
              <p className="mt-4 flex flex-wrap items-center justify-center gap-x-4 text-sm">
                <span lang={language}>{text.help}</span>
                {support?.email && (
                  <a href={`mailto:${support.email}`} className={LINK}>
                    <Mail className="size-4" aria-hidden />
                    {support.email}
                  </a>
                )}
                {whatsapp && (
                  <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noreferrer" className={LINK}>
                    <MessageCircle className="size-4" aria-hidden />
                    WhatsApp {support?.whatsapp}
                  </a>
                )}
              </p>
            )}
          </div>

          <section aria-labelledby="journey-heading" lang={language} className="w-full max-w-2xl">
            <h2 id="journey-heading" className="mb-6 text-2xl font-semibold tracking-tight sm:text-3xl">
              {text.heading}
            </h2>
            <div className="relative sm:aspect-760/560">
              <svg
                ref={route}
                aria-hidden
                viewBox="0 0 760 560"
                className="absolute inset-0 hidden size-full overflow-visible sm:block"
              >
                <path
                  d={ROUTE}
                  fill="none"
                  strokeWidth="3"
                  strokeDasharray="10 10"
                  className="animate-dash stroke-teal-700 dark:stroke-teal-300"
                  style={playState}
                />
                <circle r="13" className="fill-(--journey-mark)">
                  <animateMotion dur={`${ROUTE_SECONDS}s`} repeatCount="indefinite" path={ROUTE} />
                </circle>
              </svg>
              <ol className="space-y-3">
                {STOPS.map(({ Icon, x, y, at }, index) => (
                  <li
                    // By position, so that a change of language does not start the animation again.
                    key={index}
                    className="flex items-center gap-4 sm:absolute sm:top-(--y) sm:left-(--x) sm:w-40 sm:-translate-x-1/2 sm:-translate-y-9 sm:flex-col sm:gap-3 sm:text-center"
                    style={{ "--x": `${(x / 760) * 100}%`, "--y": `${(y / 560) * 100}%` } as CSSProperties}
                  >
                    <span
                      className="flex size-18 shrink-0 animate-ping-stop items-center justify-center rounded-full bg-white text-teal-700 shadow-lg"
                      // The step is highlighted when the dot reaches it.
                      style={{ animationDelay: `${at * ROUTE_SECONDS}s`, ...playState }}
                    >
                      <Icon className="size-8" aria-hidden />
                    </span>
                    <span>
                      <span className="block font-bold">{text.steps[index]?.title}</span>
                      <span className="block text-sm text-muted-foreground">{text.steps[index]?.text}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        </div>

        <footer className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4">
          <div className="flex gap-2">
            {LANGUAGES.map(({ code, label }) => (
              <button
                key={code}
                type="button"
                lang={code}
                aria-pressed={code === language}
                onClick={() => choose(code)}
                className="h-11 rounded-full border border-slate-400 px-4 text-sm aria-pressed:bg-white aria-pressed:text-slate-900 dark:border-white/40"
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-label={isPaused ? text.play : text.pause}
            onClick={() => {
              localStorage.setItem(PAUSE_KEY, isPaused ? "no" : "yes");
              setIsPaused(!isPaused);
            }}
            className={ROUND}
          >
            {isPaused ? <Play className="size-4" aria-hidden /> : <Pause className="size-4" aria-hidden />}
          </button>
        </footer>
      </main>
    </div>
  );
}
