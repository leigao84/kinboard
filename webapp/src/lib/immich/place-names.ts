import { immichAssetPlaceLabel, immichAssetPosition, type ImmichAsset } from "@/lib/immich/album-assets";
import { PLACE_NAMES_BUDGET_MS } from "@/lib/photo-facts";
import { attachPlaceNames } from "@/lib/photo-place";

/**
 * The place name per asset id, for /api/immich/photos. Empty while the family
 * has place names off: then no position is sent to a geocoder, and Immich's
 * own name is not shown either.
 *
 * Names are asked for in `language`, the request's negotiated locale, and
 * waited for no longer than `budgetMs`, as for uploaded and iCloud photos.
 * Where the geocoder gives none in time, the city and country Immich found
 * itself stand in. Only names leave this function, never a position.
 */
export async function immichPlaceNames(
  assets: ImmichAsset[],
  placeNames: boolean,
  language: () => Promise<string>,
  fetchImpl?: typeof fetch,
  budgetMs: number = PLACE_NAMES_BUDGET_MS,
): Promise<Map<string, string | null>> {
  const names = new Map<string, string | null>();
  if (!placeNames) return names;
  for (const asset of assets) names.set(asset.id, immichAssetPlaceLabel(asset));

  const placed = assets.flatMap((asset) => {
    const locationCoords = immichAssetPosition(asset);
    return locationCoords ? [{ id: asset.id, locationCoords }] : [];
  });
  if (placed.length === 0) return names;
  for (const { id, locationName } of await attachPlaceNames(placed, await language(), fetchImpl, Date.now(), { budgetMs })) {
    if (locationName) names.set(id, locationName);
  }
  return names;
}
