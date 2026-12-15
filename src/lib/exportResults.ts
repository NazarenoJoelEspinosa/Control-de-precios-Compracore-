import { presentationReviewReason } from "./presentationReview";
import { compareDiscounts } from "./discounts";
import { resultStatus } from "./resultFilters";
import { priceIssue } from "./pricePolicy";
import { convertPresentationPrice } from "./presentationConversions";
import type ExcelJS from "exceljs";
import type { PriceChange, PriceListItem, Product } from "@/types/database";

export interface ExportRow {
  item: PriceListItem;
  product: Product | null;
  change: PriceChange | null;
}

const STATE_LABELS: Record<PriceListItem["match_state"], string> = {
  safe: "Producto identificado",
  review: "Revisar",
  not_found: "No encontrado",
  new_product: "Nuevo producto",
  presentation_diff: "Presentación distinta",
  discontinued: "Discontinuado",
};

/** Mismos colores que usa la app (StatusBadges) para que el Excel se lea igual que la pantalla. */
const STATE_COLORS: Record<PriceListItem["match_state"], { fill: string; font: string }> = {
  safe: { fill: "FFE9F3EC", font: "FF2E7D46" },
  review: { fill: "FFFCF2E1", font: "FFB87A1F" },
  not_found: { fill: "FFFBEAE6", font: "FFC23B22" },
  new_product: { fill: "FFE9F0FA", font: "FF2C6FBB" },
  presentation_diff: { fill: "FFF1ECF7", font: "FF7B5EA7" },
  discontinued: { fill: "FFE4E8EC", font: "FF52606D" },
};

const CHANGE_STATUS_LABELS: Record<string, string> = {
  pending: "Pendiente",
  approved: "Aprobado",
  rejected: "Rechazado",
  edited: "Editado",
};

const HEADER_FILL = "FF0F6E63"; // teal-500
const TITLE_COLOR = "FF1B1F23"; // ink

interface ColumnDef {
  header: string;
  width: number;
  key: string;
}

const COLUMNS: ColumnDef[] = [
  { header: "Código interno", width: 16, key: "internal_code" },
  { header: "Código proveedor", width: 18, key: "supplier_code" },
  { header: "Descripción proveedor", width: 40, key: "supplier_description" },
  { header: "Descripción interna", width: 40, key: "internal_description" },
  { header: "Precio anterior", width: 16, key: "old_price" },
  { header: "Precio nuevo", width: 16, key: "new_price" },
  { header: "Diferencia", width: 14, key: "diff" },
  { header: "Porcentaje", width: 12, key: "percent" },
  { header: "Estado", width: 22, key: "state" },
  { header: "Estado del cambio", width: 16, key: "change_status" },
  { header: "Moneda proveedor", width: 18, key: "supplier_currency" },
  { header: "Moneda catálogo", width: 18, key: "own_currency" },
  { header: "Aviso de precio", width: 55, key: "price_issue" },
  { header: "Conversión aplicada", width: 35, key: "conversion" },
  { header: "Precio original proveedor", width: 25, key: "supplier_price" },
  { header: "Precio aplicado", width: 18, key: "price_source" },
  { header: "Columna de precio usada", width: 28, key: "price_column" },
];

export function addDetailedResultsSheet(workbook: ExcelJS.Workbook, rows: ExportRow[], title: string, sheetName: string): void {
  const netComparison = rows.some(r => r.product?.discount_mode === "before_discount" || r.item.discount_applied || r.product?.discount_mode === "net" || r.item.discount_mode === "net");
  const hasDiscount = rows.some(r => r.product?.discount != null || r.item.discount != null);
  const columns = [...COLUMNS.map(c => netComparison && ["old_price", "new_price"].includes(c.key) ? { ...c, header: c.key === "old_price" ? "Anterior neto de comparación" : "Nuevo neto de comparación" } : c), ...(hasDiscount ? [{ header: netComparison ? "Descuento OneSoft" : "Descuento OneSoft (informativo)", width: 28, key: "catalog_discount" }] : []), ...(netComparison || rows.some(r => r.item.discount != null) ? [
    { header: "Lista original OneSoft", width: 22, key: "catalog_list" }, { header: "Descuento proveedor", width: 22, key: "supplier_discount" },
    { header: "Comparación descuentos", width: 48, key: "discount_change" }, { header: "Neto proveedor antes de presentación", width: 24, key: "supplier_net" },
  ] : [])];
  const sheet = workbook.addWorksheet(sheetName, {
    views: [{ state: "frozen", ySplit: 3, showGridLines: false }],
  });

  sheet.columns = columns.map((c) => ({ key: c.key, width: c.width }));

  // Fila de título
  sheet.mergeCells(1, 1, 1, columns.length);
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = { name: "Calibri", size: 14, bold: true, color: { argb: TITLE_COLOR } };
  titleCell.alignment = { vertical: "middle" };
  sheet.getRow(1).height = 26;

  // Fila 2 vacía como respiro visual
  sheet.mergeCells(2, 1, 2, columns.length);
  sheet.getCell("A2").value = "Rojo: subas · Verde: bajas · Amarillo: pendiente de revisión · Gris: sin cambios. Consultá las columnas de estado y avisos.";
  sheet.getCell("A2").font = { name: "Calibri", size: 10, color: { argb: "FF52606D" } };
  sheet.getRow(2).height = 20;

  // Encabezado (fila 3)
  const headerRow = sheet.getRow(3);
  columns.forEach((c, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = c.header;
    cell.font = { name: "Calibri", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_FILL } };
    cell.alignment = { vertical: "middle", horizontal: "left" };
    cell.border = { bottom: { style: "thin", color: { argb: "FFFFFFFF" } } };
  });
  headerRow.height = 20;

  sheet.autoFilter = { from: { row: 3, column: 1 }, to: { row: Math.max(3, rows.length + 3), column: columns.length } };

  // Filas de datos
  rows.forEach((row, idx) => {
    const excelRow = sheet.getRow(4 + idx);
    const oldPrice = row.change?.old_price ?? row.product?.current_price ?? null;
    const conversion = row.item.matched_presentations?.find(c => c.product_id === row.product?.id);
    const issue = priceIssue(row.item, row.product);
    const newPrice = issue ? null : row.change ? row.change.final_new_price ?? row.change.new_price : conversion && row.item.parsed_price !== null ? convertPresentationPrice(row.item.parsed_price, conversion.supplier_quantity, conversion.own_quantity) : row.item.parsed_price;
    const difference = oldPrice !== null && newPrice !== null ? Math.round((newPrice - oldPrice) * 100) / 100 : null;

    excelRow.getCell(1).value = row.product?.code ?? "";
    excelRow.getCell(2).value = row.item.supplier_code;
    excelRow.getCell(3).value = row.item.supplier_description;
    excelRow.getCell(4).value = row.product?.description ?? "";
    excelRow.getCell(5).value = oldPrice;
    excelRow.getCell(6).value = newPrice;
    excelRow.getCell(7).value = difference;
    excelRow.getCell(8).value = difference !== null && oldPrice! > 0 ? difference / oldPrice! * 100 : null;
    excelRow.getCell(9).value = STATE_LABELS[row.item.match_state];
    excelRow.getCell(11).value = row.item.supplier_currency ?? row.product?.currency ?? "";
    excelRow.getCell(12).value = row.product?.currency ?? "";
    excelRow.getCell(13).value = issue ?? presentationReviewReason(row.item, row.product, row.change) ?? "";
    excelRow.getCell(14).value = conversion ? `x${conversion.supplier_quantity} → x${conversion.own_quantity}; dividir por ${conversion.supplier_quantity / conversion.own_quantity}` : "";
    excelRow.getCell(15).value = row.item.price_basis?.original_amount ?? row.item.parsed_price ?? row.item.raw_price;
    excelRow.getCell(15).numFmt = "#,##0.00";
    excelRow.getCell(16).value = row.item.price_source === "offer" ? "Oferta" : row.item.price_source === "normal" ? "Normal" : "";
    excelRow.getCell(17).value = row.item.source_price_column ?? "";
    excelRow.getCell(10).value = row.change ? CHANGE_STATUS_LABELS[row.change.status] ?? row.change.status : "";

    if (hasDiscount) { excelRow.getCell(18).value = row.product?.discount ?? ""; excelRow.getCell(18).numFmt = "@"; }

    if (netComparison || rows.some(r => r.item.discount != null)) {
      const start = 18 + Number(hasDiscount);
      excelRow.getCell(start).value = row.product?.price_before_discount ?? null;
      excelRow.getCell(start + 1).value = row.item.discount ?? "";
      excelRow.getCell(start + 2).value = compareDiscounts(row.product?.discount, row.item.discount);
      excelRow.getCell(start + 3).value = row.item.parsed_price;
      excelRow.getCell(start).numFmt = "#,##0.00"; excelRow.getCell(start + 1).numFmt = "@"; excelRow.getCell(start + 3).numFmt = "#,##0.00";
    }

    [5, 6, 7].forEach((col) => {
      excelRow.getCell(col).numFmt = row.product?.currency === "USD" ? '"USD" #,##0.00' : '"$" #,##0.00';
    });
    excelRow.getCell(8).numFmt = '0.0"%"';

    const stateCell = excelRow.getCell(9);
    const colors = STATE_COLORS[row.item.match_state];
    stateCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: colors.fill } };
    stateCell.font = { color: { argb: colors.font }, bold: true, size: 10 };
    stateCell.alignment = { vertical: "middle" };

    // Bandas alternadas para que se lea mejor con muchas filas
    if (idx % 2 === 1) {
      for (let col = 1; col <= columns.length; col++) {
        if (col === 9) continue; // no pisar el color de estado
        excelRow.getCell(col).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF7F8F9" } };
      }
    }

    for (let col = 1; col <= columns.length; col++) {
      excelRow.getCell(col).border = { bottom: { style: "hair", color: { argb: "FFE4E8EC" } } };
    }
    excelRow.height = Math.min(400, Math.max(26, Math.ceil(Math.max(row.product?.description.length ?? 0, row.item.supplier_description.length) / 38) * 14 + 6));
    for (const col of [3, 4, 13, 14]) excelRow.getCell(col).alignment = { vertical: "middle", wrapText: true };
    for (const col of [1, 2]) excelRow.getCell(col).numFmt = "@";
    const status = resultStatus(row);
    const review = ["identification", "presentations", "price", "pending"].includes(status);
    if (review) for (const col of [10, 13]) {
      excelRow.getCell(col).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF3CD" } };
    }
    if (difference !== null) for (const col of [7, 8]) {
      excelRow.getCell(col).fill = { type: "pattern", pattern: "solid", fgColor: { argb: difference > 0 ? "FFFDE9E7" : difference < 0 ? "FFE8F4EA" : "FFF0F2F4" } };
      excelRow.getCell(col).font = { name: "Calibri", size: 11, bold: true, color: { argb: difference > 0 ? "FF9C2920" : difference < 0 ? "FF236B38" : "FF52606D" } };
    }
  });
}

async function buildWorkbook(rows: ExportRow[], title: string, sheetName: string): Promise<ExcelJS.Workbook> {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "CompraCore"; workbook.created = new Date();
  addDetailedResultsSheet(workbook, rows, title, sheetName);
  return workbook;
}

async function downloadWorkbook(workbook: ExcelJS.Workbook, fileName: string) {
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

/** Exporta todos los resultados de la sesión, con las dos descripciones (proveedor e interna) — ocultá o borrá la que no necesites al imprimir. */
export async function exportAllResults(rows: ExportRow[], fileName: string) {
  const workbook = await buildWorkbook(rows, "PriceCore — Resultados de la comparación", "Resultados");
  await downloadWorkbook(workbook, fileName);
}

/** Exporta solo los cambios aprobados — el archivo que efectivamente se usa para actualizar el sistema de gestión. */
export async function exportApprovedOnly(rows: ExportRow[], fileName: string) {
  const approved = rows.filter((r) => resultStatus(r) === "approved");
  const workbook = await buildWorkbook(approved, "PriceCore — Cambios aprobados", "Aprobados");
  await downloadWorkbook(workbook, fileName);
}

