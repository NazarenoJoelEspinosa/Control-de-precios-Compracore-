import Papa from "papaparse";
import type { SourceRow } from "@/types/database";
export interface ParsedFile {
  headers: string[];
  rows: Record<string, unknown>[];
  headerRowIndex: number;
  sources?: SourceRow[];
  sheetName?: string;
  sheets?: Omit<ParsedFile, "sheets">[];
}
export async function parseSpreadsheetFile(file: File): Promise<ParsedFile> {
  if (file.name.toLowerCase().endsWith(".csv")) {
    const result = Papa.parse<string[]>(await file.text(), { skipEmptyLines: false, dynamicTyping: false });
    const matrix = result.data;
    const parsed = fromMatrix(matrix, file.name);
    return { ...parsed, sheets: [parsed] };
  }
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellText: true, cellNF: true });
  const sheets = workbook.SheetNames.map(name => {
    const sheet = workbook.Sheets[name];
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "", blankrows: true });
    const parsed = fromMatrix(matrix, name);
    const offset = XLSX.utils.decode_range(sheet["!ref"] || "A1").s;
    parsed.sources?.forEach(source => {
      const formatted: Record<string, string> = {};
      parsed.headers.forEach((header, col) => {
        const cell = sheet[XLSX.utils.encode_cell({ r: source.row - 1 + offset.r, c: col + offset.c })];
        if (cell) formatted[header] = XLSX.utils.format_cell(cell);
      });
      source.row += offset.r;
      source.formatted = formatted;
    });
    return parsed;
  });
  return { ...(sheets[0] ?? fromMatrix([], "")), sheets };
}
function fromMatrix(matrix: unknown[][], sheetName: string): ParsedFile {
  const headerRowIndex = findHeaderRow(matrix);
  const counts = new Map<string, number>();
  const columns = (matrix[headerRowIndex] ?? []).map((h, i) => {
    const label = String(h ?? "").trim() || `Columna ${i + 1}`;
    const n = (counts.get(label) ?? 0) + 1; counts.set(label, n);
    return n === 1 ? label : `${label} (${n})`;
  });
  const rows: Record<string, unknown>[] = [], sources: SourceRow[] = [];
  matrix.slice(headerRowIndex + 1).forEach((values, index) => {
    if (!values?.some(v => v !== "" && v != null)) return;
    rows.push(Object.fromEntries(columns.map((header, i) => [header, values[i] ?? ""])));
    sources.push({ sheet: sheetName, row: headerRowIndex + index + 2 });
  });
  return { headers: columns, rows, sources, headerRowIndex, sheetName };
}
function findHeaderRow(matrix: unknown[][]): number {
  for (let i = 0; i < Math.min(matrix.length, 15); i++) {
    if ((matrix[i] ?? []).filter(c => typeof c === "string" && c.trim().length > 1).length >= 2) return i;
  }
  return 0;
}
