import type { GalleryPhoto } from "@/lib/images";
import { HERITAGE_SITES, type PublishedContribution } from "@/types/contribution";

let cached: { expiresAt: number; request: Promise<GalleryPhoto[]> } | null = null;

function isPublishedContribution(value: unknown): value is PublishedContribution {
  if (!value || typeof value !== "object") return false;
  const photo = value as Record<string, unknown>;
  return (
    typeof photo.id === "string" &&
    (HERITAGE_SITES as readonly unknown[]).includes(photo.site) &&
    typeof photo.description === "string" &&
    typeof photo.story === "string" &&
    (photo.lang === "en" || photo.lang === "ne") &&
    (typeof photo.contributor === "string" || photo.contributor === null) &&
    typeof photo.createdAt === "number" &&
    Number.isInteger(photo.width) &&
    Number.isInteger(photo.height) &&
    Number(photo.width) > 0 &&
    Number(photo.height) > 0
  );
}

export async function fetchCommunityPhotos(): Promise<GalleryPhoto[]> {
  if (cached && cached.expiresAt > Date.now()) return cached.request;
  const request = (async () => {
    const response = await fetch("/api/contributions", { cache: "no-store" });
    if (!response.ok) throw new Error(`Could not load approved visitor photos (${response.status}).`);
    const data: unknown = await response.json();
    if (!Array.isArray(data) || !data.every(isPublishedContribution)) {
      throw new Error("The approved visitor photo response was invalid.");
    }

    return data.map((photo) => {
      const src = `/api/contributions/${encodeURIComponent(photo.id)}/image`;
      return {
        site: photo.site,
        alt: photo.description,
        contribution: { story: photo.story, lang: photo.lang, contributor: photo.contributor },
        thumb: { src, srcSet: `${src} ${photo.width}w`, width: photo.width, height: photo.height },
        full: [{ src, width: photo.width, height: photo.height }],
      };
    });
  })();
  cached = { request, expiresAt: Date.now() + 60_000 };
  void request.catch(() => {
    if (cached?.request === request) cached = null;
  });
  return request;
}
