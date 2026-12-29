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

/** The file of a report, the same whether it is downloaded or shared. */
export const csvFile = (name: string, csv: string): File =>
  // Without the mark at the start, Excel does not read the text as UTF-8.
  new File(["\uFEFF", csv], `${name}.csv`, { type: "text/csv" });
