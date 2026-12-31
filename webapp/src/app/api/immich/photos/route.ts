import { NextRequest, NextResponse } from "next/server";
import { getLocale } from "next-intl/server";
import { createAdminClient } from "@/lib/db/server";
import { getMergedSetting } from "@/lib/integration-secrets";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import {
  immichAssetPlaceLabel,
  immichAssetPosition,
  readImmichAlbumAssets,
  type ImmichAsset,
} from "@/lib/immich/album-assets";
import { readImmichRandomAssets } from "@/lib/immich/random-assets";
import { attachPlaceNames } from "@/lib/photo-place";
import { PLACE_NAMES_BUDGET_MS } from "@/lib/photo-facts";
import { photoPlaceNamesOn, type ScreensaverSettings } from "@/types/screensaver";

interface ImmichSettings {
  url: string;
  api_key: string;
  selected_album?: string;
}

// GET: Fetch photos from Immich
// Proxies the family's own Immich server using the API key stored for them,
// so the family id in the query decided whose photo library got read.
export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const searchParams = request.nextUrl.searchParams;
  const familyId = searchParams.get("family_id");
  const albumId = searchParams.get("album_id");
  const albumIds = searchParams.get("album_ids"); // Comma-separated list of album IDs
  const limitParam = searchParams.get("limit");
  const limit = limitParam ? parseInt(limitParam) : 0; // 0 = no limit
  const random = searchParams.get("random") === "true";

  if (!familyId) {
    return NextResponse.json(
      { error: "family_id is required" },
      { status: 400 }
    );
  }

  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  // Get Immich settings (with secrets merged in) from the database
  const immichSettings = await getMergedSetting<ImmichSettings>(familyId, "immich");

  if (!immichSettings) {
    return NextResponse.json(
      { error: "Immich not configured" },
      { status: 401 }
    );
  }

  if (!immichSettings.url || !immichSettings.api_key) {
    return NextResponse.json(
      { error: "Immich URL or API key not configured" },
      { status: 401 }
    );
  }

  const targetAlbumId = albumId || immichSettings.selected_album;
  const targetAlbumIds = albumIds ? albumIds.split(",") : (targetAlbumId ? [targetAlbumId] : []);

  try {
    let assets: ImmichAsset[] = [];

    if (targetAlbumIds.length > 0) {
      // Only ever the albums asked for: see lib/immich/album-assets.ts for
      // how each Immich version is read, and why an unreadable album gives
      // no photos rather than the whole library (#536).
      const albumPromises = targetAlbumIds.map((id) =>
        readImmichAlbumAssets(immichSettings.url, immichSettings.api_key, id),
      );

      const albumResults = await Promise.all(albumPromises);
      assets = albumResults.flat();
      console.log(`Total assets from all albums: ${assets.length}`);
    } else {
      // No album: random images from the whole library, asked for the way
      // Immich understands (POST search/random, or assets/random before
      // v1.116). If Immich cannot give any, this is an empty list and a log
      // line, not an error — see lib/immich/random-assets.ts.
      assets = await readImmichRandomAssets(immichSettings.url, immichSettings.api_key, limit);
    }

    // Filter to only images
    const beforeFilter = assets.length;
    assets = assets.filter((asset) => asset.type === "IMAGE");
    console.log(`Filtered ${beforeFilter} -> ${assets.length} (removed ${beforeFilter - assets.length} non-images)`);

    // Shuffle if random requested
    if (random) {
      assets = assets.sort(() => Math.random() - 0.5);
    }

    // Limit results only if limit is specified
    if (limit > 0) {
      assets = assets.slice(0, limit);
    }

    // Whether this family turned place names on (Settings -> Screensaver;
    // off until then). Off, no position is sent to a geocoder and no
    // place is named, as on the iCloud route.
    const db = createAdminClient();
    const { data: saverData } = await db
      .from("settings")
      .select("value")
      .eq("family_id", familyId)
      .eq("key", "screensaver")
      .maybeSingle();
    const placeNames = photoPlaceNamesOn(
      (saverData as { value: ScreensaverSettings | null } | null)?.value,
    );

    // The place each photo was taken, as a name alone: the position
    // Immich holds is resolved on the server, in the language the asking
    // screen reads, waiting only the shared budget — what is not named by
    // then is named from the cache on a later fetch. Where the geocoder
    // cannot answer, Immich's own city and country stand instead, so a
    // photo Immich could place is never left placeless. Coordinates
    // themselves never leave the server.
    const named = placeNames
      ? await attachPlaceNames(
          assets.map((asset) => ({ asset, locationCoords: immichAssetPosition(asset) })),
          await getLocale(),
          undefined,
          Date.now(),
          { budgetMs: PLACE_NAMES_BUDGET_MS },
        )
      : assets.map((asset) => ({ asset, locationName: null }));

    // Build photo URLs (using proxy to handle authentication)
    const photos = named.map(({ asset, locationName }) => ({
      id: asset.id,
      url: `/api/immich/image?family_id=${familyId}&asset_id=${asset.id}&size=preview`,
      originalUrl: `/api/immich/image?family_id=${familyId}&asset_id=${asset.id}&size=original`,
      fileName: asset.originalFileName,
      date: asset.localDateTime,
      isFavorite: asset.isFavorite,
      locationName: locationName ?? (placeNames ? immichAssetPlaceLabel(asset) : null),
    }));

    return NextResponse.json({ photos });
  } catch (err) {
    console.error("Error fetching Immich photos:", err);
    return NextResponse.json(
      { error: "Failed to connect to Immich" },
      { status: 500 }
    );
  }
}
