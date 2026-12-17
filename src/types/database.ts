/**
 * Tipos de dominio de PriceCore — versión local-first (sin backend).
 * Todo vive en IndexedDB, en el navegador. No hay owner_id ni RLS: es una
 * sola persona usando su propia máquina.
 */

export type MatchLevel = "code_prefix" | "exact_code" | "normalized_code" | "equivalence" | "code_family" | "description" | "none";
export type MatchState = "safe" | "review" | "not_found" | "new_product" | "presentation_diff" | "discontinued";
export type PriceListStatus = "uploaded" | "mapped" | "processing" | "processed" | "error";
export type PriceChangeStatus = "pending" | "approved" | "rejected" | "edited";
export type Currency = "ARS" | "USD";

export interface FamilyEquivalence { id: string; own_label: string; supplier_label: string; created_at: string }
export interface SourceRow { sheet: string; row: number; formatted?: Record<string, string> }
export type DiscountMode = "informative" | "before_discount" | "net";
export interface PriceBasis { net_amount?: number; quantity_source?: "column" | "unit_price" | "unknown"; mode: "unit" | "quoted"; quoted_quantity: number; packaging_quantity: number | null; original_base: string; original_amount: number; unit_price: number }
export interface ImportReportRow { source: SourceRow; code: string; original: Record<string, unknown>; status: string; reason: string }
export interface ApprovalRecord { price: number; currency: Currency; decided_at: string | null; replaced_at: string; reason: string }

export interface Supplier {
  family_equivalences?: FamilyEquivalence[];
  id: string;
  name: string;
  code: string;
  email: string;
  phone: string;
  active: boolean;
  price_includes_vat: boolean;
  vat_rate: number;
  default_currency: Currency;
  notes: string;
  /** Comparar códigos con/sin ET- únicamente para este proveedor. */
  ignore_et_prefix?: boolean;
  presentation_increase_percent?: number;
  presentation_decrease_percent?: number;
  /** Datos libres para que el usuario configure cada proveedor sin depender de campos rígidos. */
  categories?: string[];
  conditions?: string;
  deleted_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupplierColumnConfig {
  id: string;
  supplier_id: string;
  code_column: string | null;
  alternate_code_column?: string | null;
  use_alternate_for_conflicts?: boolean;
  ambiguous_primary_codes?: string[];
  base_column?: string | null;
  packaging_column?: string | null;
  price_mode?: "unit" | "quoted";
  base_rules?: Record<string, number>;
  description_column: string | null;
  price_column: string | null;
  offer_price_column?: string | null;
  prefer_offer?: boolean;
  unit_column: string | null;
  brand_column: string | null;
  ean_column: string | null;
  currency_column: string | null;
  price_number_format?: "auto" | "comma_decimal" | "dot_decimal";
  discount_column?: string | null;
  discount_mode?: DiscountMode;
  discount_empty_is_zero?: boolean;
  discount_offers?: boolean;
  catalog_discount_mode?: DiscountMode;
  catalog_discount_empty_is_zero?: boolean;
  catalog_discount_column?: string | null;
  catalog_number_format?: "auto" | "comma_decimal" | "dot_decimal";
}

export interface Product {
  /** Unavailable from this supplier, remembered independently of OneSoft catalog activity. */
  supplier_discontinued?: boolean;
  id: string;
  /** Proveedor "dueño" de este producto — el catálogo es una carpeta por
   * proveedor, nunca compartido entre proveedores. Un mismo código puede
   * repetirse entre proveedores distintos sin chocar. */
  supplier_id: string;
  code: string;
  description: string;
  brand: string;
  unit: string;
  currency: Currency;
  current_price: number;
  /** Dato original de OneSoft, informativo: no se aplica a current_price. */
  discount?: string | null;
  discount_mode?: DiscountMode;
  price_before_discount?: number;
  active: boolean;
  created_at: string;
  updated_at: string;
  normalized_code?: string;
}

export interface PriceList {
  import_report?: ImportReportRow[];
  supplements?: { file_name: string; applied_at: string; added: number; changed: number; previous_approvals?: { product_id: string; supplier_code: string; price: number; currency: Currency; decided_at: string | null }[] }[];
  id: string;
  supplier_id: string;
  file_name: string;
  row_count: number;
  status: PriceListStatus;
  column_mapping: Record<string, string> | null;
  created_at: string;
}

/** Cantidades confirmadas por el usuario, nunca inferidas del precio. */
export interface PresentationConversion {
  product_id: string;
  supplier_quantity: number;
  own_quantity: number;
  source?: "dictionary" | "confirmed" | "automatic_unit" | "automatic_quantity" | "automatic_code_price";
  basis_conflict?: { imported: number; learned: number };
}

export interface PriceListItem {
  /** Review rule captured for this comparison; old backups retain their behavior. */
  review_policy?: "exceptions_30";
  discount?: string | null;
  discount_mode?: DiscountMode;
  discount_applied?: boolean;
  source_row?: SourceRow;
  code_source?: "primary" | "alternate";
  price_basis?: PriceBasis;
  quantity_review?: Record<string, string>;
  measure_exception?: { differences: string[]; reason: string; recorded_at: string };
  id: string;
  price_list_id: string;
  supplier_code: string;
  supplier_description: string;
  supplier_unit: string;
  supplier_brand: string;
  supplier_currency?: Currency | null;
  currency_error?: string | null;
  comparison_error?: string | null;
  raw_price: string;
  price_source?: "normal" | "offer";
  source_price_column?: string;
  parsed_price: number | null;
  parse_error: string | null;
  matched_product_id: string | null;
  candidate_product_ids?: string[];
  review_reason?: string;
  presentation_limits?: { increase: number; decrease: number };
  /** Snapshot de las presentaciones usadas en esta comparación. */
  matched_presentations?: PresentationConversion[];
  match_level: MatchLevel | null;
  match_score: number | null;
  match_state: MatchState;
  raw_data: Record<string, unknown>;
  created_at: string;
}

export interface ComparisonSession {
  id: string;
  supplier_id: string;
  price_list_id: string;
  total_items: number;
  safe_matches: number;
  review_items: number;
  not_found_items: number;
  new_products: number;
  presentation_diff_items: number;
  discontinued_items: number;
  price_increases: number;
  price_decreases: number;
  price_unchanged: number;
  approved_changes: number;
  status: "open" | "closed";
  closed_at?: string;
  catalog_snapshot?: Product[];
  /** Candidatos del proveedor por artículo propio; nunca a la inversa. */
  catalog_candidates?: Record<string, string[]>;
  created_at: string;
}

export interface PriceChange {
  approval_history?: ApprovalRecord[];
  id: string;
  comparison_session_id: string;
  price_list_item_id: string;
  product_id: string;
  old_price: number;
  new_price: number;
  final_new_price: number | null;
  old_currency: Currency;
  new_currency: Currency;
  diff_absolute: number;
  diff_percent: number | null;
  status: PriceChangeStatus;
  decided_at: string | null;
  created_at: string;
}

export interface Equivalence {
  supplier_quantity?: number;
  own_quantity?: number;
  id: string;
  supplier_id: string;
  supplier_code: string;
  product_id: string;
  decision: "confirmed" | "rejected";
  origin: "manual" | "auto_exact_code" | "auto_normalized_code";
  confidence: number | null;
  created_at: string;
  updated_at: string;
}

/** Código de proveedor confirmado como "no existe / no lo vendemos más" — se
 * recuerda para no volver a preguntar en la próxima lista de ese proveedor. */
export interface DiscontinuedCode {
  id: string;
  supplier_id: string;
  supplier_code: string;
  created_at: string;
}

export interface PresentationRule {
  id: string;
  supplier_id: string;
  supplier_label: string;
  own_label: string;
  factor: number;
  supplier_pattern?: string;
  own_pattern?: string;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface MatchingSettings {
  id: "thresholds";
  safe_min: number;
  review_min: number;
  max_candidates?: number;
  enable_code_family?: boolean;
  enable_description?: boolean;
  remember_column_mapping?: boolean;
  auto_confirm_exact?: boolean;
}

export type UndoStore = "products" | "priceLists" | "suppliers" | "priceListItems" | "priceChanges" | "equivalences" | "discontinuedCodes" | "comparisonSessions" | "presentationRules";
export interface UndoPatch { store: UndoStore; id: string; before: unknown | null; after: unknown | null }
export interface UndoAction { id: string; sequence: number; label: string; session_id?: string; supplier_id?: string; created_at: string; patches: UndoPatch[] }

