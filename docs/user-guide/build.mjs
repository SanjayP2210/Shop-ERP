// Makes the PDFs of the user guide with an installed Chrome or Edge: node docs/user-guide/build.mjs
// Set CHROME to the path of the browser if it is not found.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { contents, flow, flowTitle, note, sections, subtitle, title } from "./content.mjs";

const here = import.meta.dirname;
const browser = [
  process.env.CHROME,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));
if (!browser) throw new Error("No Chrome or Edge found. Set CHROME to its path.");

const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const rich = (text) => escape(text).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");

function html(language, index) {
  const t = (pair) => rich(pair[index]);
  return `<!doctype html><html lang="${language}"><meta charset="utf-8"><title>${t(title)}</title><style>
  @page { size: A4; margin: 14mm 14mm 16mm; @bottom-right { content: counter(page); font: 9pt sans-serif; } }
  body { font: 10.5pt/1.55 "Segoe UI", "Nirmala UI", "Noto Sans Gujarati", sans-serif; color: #111827; margin: 0; }
  h1 { font-size: 24pt; color: #0f766e; margin: 0; }
  h2 { font-size: 14pt; color: #0f766e; margin: 0 0 3mm; border-bottom: 1.5pt solid #0f766e; }
  b { color: #134e4a; }
  .flow { display: flex; flex-wrap: wrap; gap: 2mm; align-items: center; }
  .flow span { border: 1pt solid #0f766e; border-radius: 2mm; padding: 1.5mm 3mm; background: #f0fdfa; }
  .note { background: #f3f4f6; border-radius: 2mm; padding: 3mm; }
  section { break-inside: avoid; margin-top: 8mm; }
  img { display: block; width: 100%; max-height: 105mm; object-fit: contain; border: 0.5pt solid #d1d5db; border-radius: 2mm; }
  img.logo { width: 70mm; border: 0; margin-bottom: 4mm; }
  li { margin-bottom: 1.5mm; }
  a { color: inherit; text-decoration: none; }
  </style><body>
  <img class="logo" src="${pathToFileURL(join(here, "images/logo.png"))}" alt="ShopLedgix"><h1>${t(title)}</h1><p>${t(subtitle)}</p><p class="note">${t(note)}</p>
  <h2>${t(flowTitle)}</h2><div class="flow">${flow.map((step) => `<span>${t(step)}</span>`).join("→")}</div>
  <h2 style="margin-top:8mm">${t(contents)}</h2>
  <ol>${sections.map((s, i) => `<li><a href="#s${i}">${t(s.title)}</a></li>`).join("")}</ol>
  <div style="break-after:page"></div>
  ${sections
    .map(
      (s, i) => `<section id="s${i}"><h2>${i + 1}. ${t(s.title)}</h2>
  <img src="${pathToFileURL(join(here, "images", `${s.image}.jpg`))}" alt="">
  <ol>${s.steps.map((step) => `<li>${t(step)}</li>`).join("")}</ol></section>`,
    )
    .join("")}
  </body></html>`;
}

const work = mkdtempSync(join(tmpdir(), "user-guide-"));
try {
  for (const [index, language] of ["en", "gu"].entries()) {
    const source = join(work, `${language}.html`);
    const target = join(here, "../../frontend/public/guides", `shopledgix-user-guide-${language}.pdf`);
    writeFileSync(source, html(language, index));
    execFileSync(
      browser,
      [
        "--headless=new",
        "--disable-gpu",
        `--user-data-dir=${join(work, "profile")}`,
        "--no-pdf-header-footer",
        `--print-to-pdf=${target}`,
        pathToFileURL(source).href,
      ],
      { stdio: "ignore", timeout: 120_000 },
    );
    console.log(target);
  }
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
