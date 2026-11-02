/** One CSV row (RFC 4180). Cells starting with = + - @ are prefixed so spreadsheets do not run them. */
export function csvRow(cells: Array<string | number | null | undefined>): string {
  return cells
    .map((cell) => {
      let value = cell === null || cell === undefined ? "" : String(cell);
      if (/^[=+\-@\t\r]/.test(value)) value = `'${value}`;
      return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
    })
    .join(",");
}
