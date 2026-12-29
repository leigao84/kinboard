import { useTranslations } from "next-intl";
import { canonicalUnit } from "@/lib/recipe-import";
import { unitMessageId } from "@/lib/shopping-list";

/**
 * A stored unit in the family's language, counted ("2 Zehen", "2 cloves").
 * Units are stored as German labels, whatever the language of the board or
 * of an imported page (lib/recipe-import.ts); one there is no word for is
 * shown as stored.
 */
export function useUnitWord(): (unit: string, count: number) => string {
  const t = useTranslations("shopping.units");
  return (unit, count) => {
    const id = unitMessageId(canonicalUnit(unit) ?? unit);
    return id ? t(id, { count }) : unit;
  };
}
