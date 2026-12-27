/** A column of a download. Dates and amounts are written as the API sends them, so that a spreadsheet can use them. */
export interface CsvColumn<Row> {
  header: string;
  value: (row: Row) => string | number | undefined;
}

/** A spreadsheet would run a text that starts like this as a formula, for example a customer named `=1+1`. */
const FORMULA = /^[=+\-@\t\r\n]/;
const NUMBER = /^-?\d+(?:\.\d+)?$/;

function field(value: string | number | undefined): string {
  const text = String(value ?? "");
  const safe = FORMULA.test(text) && !NUMBER.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function toCsv<Row>(columns: readonly CsvColumn<Row>[], rows: readonly Row[]): string {
  const lines = [columns.map(({ header }) => header), ...rows.map((row) => columns.map(({ value }) => value(row)))];
  return lines.map((line) => `${line.map(field).join(",")}\r\n`).join("");
}

/** Lets the browser save a file. Nothing is sent. */
export function downloadCsv(name: string, csv: string): void {
  // Without the mark at the start, Excel does not read the text as UTF-8.
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name}.csv`;
  link.click();
  // Some browsers read the file only after the click.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
