import { useEffect, useState, type CSSProperties } from "react";
import { virtualTourEmbedUrl } from "@/lib/virtual-tour";
import "./cover-media.css";

/**
 * Living Guide cover (Splošno → Prva stran). coverMode NULL — or a chosen
 * mode whose media are missing — keeps the historic behaviour: the virtual
 * tour when set, otherwise the hero photo.
 */
export type GuestCover =
  | { kind: "tour"; url: string }
  | { kind: "video"; url: string; poster: string | null }
  | { kind: "photos"; urls: string[] }
  | { kind: "hero"; url: string | null };

export const COVER_SLIDE_MS = 5000;

const managed = (url: unknown): url is string =>
  typeof url === "string" && /^\/api\/storage\/(?:img|video)\//.test(url);

export function resolveGuestCover(tenant: any, heroUrl?: string | null): GuestCover {
  const mode = tenant?.coverMode;
  if (mode === "video" && managed(tenant?.coverVideoUrl)) {
    return { kind: "video", url: tenant.coverVideoUrl, poster: managed(tenant?.coverVideoPosterUrl) ? tenant.coverVideoPosterUrl : null };
  }
  if (mode === "photos") {
    const urls = (Array.isArray(tenant?.coverPhotos) ? tenant.coverPhotos : []).filter(managed);
    if (urls.length) return { kind: "photos", urls };
  }
  const tour = virtualTourEmbedUrl(tenant?.tourUrl);
  if (tour) return { kind: "tour", url: tour };
  const hero = heroUrl === undefined ? tenant?.livingGuideHeroUrl || tenant?.heroUrl || null : heroUrl;
  return { kind: "hero", url: hero };
}

/** Index of the visible slide; static for a single photo or reduced motion. */
export function useCoverSlide(count: number): number {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    setIndex(0);
    if (count < 2) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") setIndex((current) => (current + 1) % count);
    }, COVER_SLIDE_MS);
    return () => window.clearInterval(timer);
  }, [count]);
  return count ? index % count : 0;
}

/** Image the landing ink samples: current slide, video poster or hero. */
export function coverInkSource(cover: GuestCover, slide: number): string | undefined {
  if (cover.kind === "photos") return cover.urls[slide];
  if (cover.kind === "video") return cover.poster ?? undefined;
  if (cover.kind === "hero") return cover.url ?? undefined;
  return undefined;
}

/** Photo slideshow or muted looping video; the poster stays underneath. */
export function CoverMediaLayer({ cover, slide, imageStyle }: { cover: GuestCover; slide: number; imageStyle?: CSSProperties }) {
  if (cover.kind === "photos") {
    return <>
      {cover.urls.map((url, index) => (
        <img
          key={url}
          src={url}
          alt=""
          className={`lg-cover-slide${index === slide ? " is-on" : ""}`}
          fetchPriority={index === 0 ? "high" : "low"}
          loading={index === 0 ? "eager" : "lazy"}
          decoding="async"
          data-testid="cover-slide"
        />
      ))}
    </>;
  }
  if (cover.kind === "video") {
    return <>
      {cover.poster && <img src={cover.poster} alt="" className="lg-cover-slide is-on" fetchPriority="high" decoding="async" style={imageStyle} />}
      <video
        className="lg-cover-video"
        src={cover.url}
        poster={cover.poster ?? undefined}
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        data-testid="cover-video"
      />
    </>;
  }
  return null;
}
