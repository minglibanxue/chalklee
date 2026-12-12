import { conversionFallbackAllowed } from "../settings/ai";
import { switchConversionOcrForBalance, type ChosenOcr } from "../settings/ocr";

/**
 * What a conversion asks once the balance of the OCR it reads with runs out. With 余额不足时改用其他模型 on, another
 * OCR added goes on and becomes ChalkLee AI's choice; never one this conversion found out of balance already. None,
 * and the conversion model reads the rest of the pages, as it does with the switch off.
 */
export function conversionOcrFallback(first: ChosenOcr | undefined): () => Promise<ChosenOcr | undefined> {
  let current = first;
  const spent: string[] = [];
  return async () => {
    if (!current || !await conversionFallbackAllowed().catch(() => false)) return undefined;
    spent.push(current.id);
    current = await switchConversionOcrForBalance(current.id, spent);
    return current;
  };
}
