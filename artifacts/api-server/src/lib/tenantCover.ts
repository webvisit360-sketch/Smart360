/**
 * Living Guide cover choice (Splošno → Prva stran).
 *
 * coverMode NULL keeps the historic behaviour (virtual tour when set,
 * otherwise the hero photo). Cover media only ever come from the dedicated
 * upload endpoints, so a PATCH may reorder/remove photos and remove the
 * video, but never introduce a URL the server did not store itself.
 */
export const COVER_MODES = ["tour", "video", "photos"] as const;
export type CoverMode = (typeof COVER_MODES)[number];
export const COVER_PHOTOS_MAX = 12;

type CoverState = {
  coverPhotos: string[] | null;
  coverVideoUrl: string | null;
};

export function validateCoverPatch(data: Record<string, unknown>, before: CoverState): string | null {
  const mode = data["coverMode"];
  if (mode !== undefined && mode !== null && !COVER_MODES.includes(mode as CoverMode)) {
    return "Neveljaven način prve strani.";
  }
  const video = data["coverVideoUrl"];
  if (video !== undefined && video !== null && video !== before.coverVideoUrl) {
    return "Video za prvo stran naložite z gumbom za nalaganje.";
  }
  const photos = data["coverPhotos"];
  if (photos !== undefined) {
    if (!Array.isArray(photos)) return "Neveljaven seznam fotografij prve strani.";
    const current = new Set(before.coverPhotos ?? []);
    const seen = new Set<string>();
    for (const url of photos) {
      if (typeof url !== "string" || !current.has(url) || seen.has(url)) {
        return "Fotografije prve strani lahko samo razvrstite ali odstranite; nove naložite z gumbom za nalaganje.";
      }
      seen.add(url);
    }
  }
  return null;
}

/** Removing the video also removes its poster frame. */
export function coverPatchSideEffects(data: Record<string, unknown>): Record<string, unknown> {
  return data["coverVideoUrl"] === null ? { coverVideoPosterUrl: null } : {};
}
