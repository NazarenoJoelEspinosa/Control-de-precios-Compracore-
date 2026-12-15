import { savePieceLinks } from "./pieceLinks";
import type { ComparisonSession, PriceListItem, PresentationConversion } from "@/types/database";
export async function savePresentations(session: ComparisonSession, item: PriceListItem, conversions: PresentationConversion[]): Promise<void> {
  await savePieceLinks(session, [{ itemId: item.id, conversions, replaceAll: true, confirmPriceBase: true }]);
}
