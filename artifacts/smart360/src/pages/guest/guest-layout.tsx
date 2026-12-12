import { ReactNode, useEffect } from "react";
import { IconSprite } from "./IconSprite";
import { useLocation, useSearch } from "wouter";
import { useGetPublicTenant } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { usePublishedFreshness } from "@/hooks/use-published-freshness";
import { canRegisterGuestWorker, canRegisterLivingGuideWorker } from "../living-guide/living-guide-offline-model";
import { registerLivingGuideWorker, registerPassthroughGuestWorker } from "../living-guide/living-guide-worker-registration";
import { resolveLang } from "./i18n";
import { installTapFeedback } from "./tap-feedback";
import {
  clearGuestLoadRetryGuard,
  GuestLoadRecovery,
} from "./guest-load-recovery";

// Both themes ship in the main bundle, scoped to html[data-theme="..."] by
// the scope-themes vite plugin. Switching is done purely via the attribute,
// so layout rules are already applied at the very first paint.
import "../../styles/tema-sredozemska.css";
import "../../styles/tema-poteg.css";

export default function GuestLayout({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [location] = useLocation();
  const slug = location.split("/").filter(Boolean)[0] ?? "";
  const searchStr = useSearch();
  const searchParams = new URLSearchParams(searchStr);
  const livingGuidePreview =
    import.meta.env.DEV && searchParams.get("ui") === "living-guide";

  // One delegated haptic-only listener for every active guest UI.
  useEffect(() => installTapFeedback(), []);
  // Isti izračun jezika kot GuestHost (resolveLang: ?lang → zapomnjena izbira
  // → jezik brskalnika), da OBA zadeneta ISTI predpomnjeni vnos. Prej je ta
  // komponenta uporabljala surov ?lang in je lahko obstajala druga, sveža
  // kopija najemnika, medtem ko je GuestHost bral zastarelo.
  const lang = resolveLang(slug || "", searchParams.get("lang"), null);
  const isPreview = searchParams.get("preview") === "1";

  const { data: tenant, error, isError } = useGetPublicTenant(
    slug || "", 
    { lang, preview: isPreview ? true : undefined },
    // retry: false — an unknown slug must show the 404 immediately, not after
    // three retries of a request that will always 404.
    {
      query: {
        enabled: !!slug,
        retry: false,
        queryKey: ['getPublicTenant', slug, lang, isPreview],
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        refetchOnMount: false,
        placeholderData: (previousTenant) =>
          previousTenant?.slug === slug ? previousTenant : undefined,
      },
    }
  );
  const isLivingGuideMode =
    livingGuidePreview || tenant?.guestUiMode === "living-guide";
  usePublishedFreshness(slug, lang, !isPreview && !!tenant && isLivingGuideMode);

  useEffect(() => {
    // Custom-domain root/host aliases are NOT within the canonical manifest
    // scope. Only canonical published guest paths register; dev is intentional.
    const workerRoute = {
      slug, tenantSlug: tenant?.slug, mode: tenant?.guestUiMode,
      pathname: window.location.pathname, search: window.location.search,
    };
    if (!("serviceWorker" in navigator) || !canRegisterGuestWorker(workerRoute)) return;
    if (!canRegisterLivingGuideWorker(workerRoute)) return registerPassthroughGuestWorker(slug);
    // Publication events are handled by usePublishedFreshness, which defers
    // applying a new snapshot until typed messages and tours are safe.
    return registerLivingGuideWorker(slug, lang, () => {});
  }, [tenant?.slug, tenant?.guestUiMode, slug, lang, searchStr, queryClient]);

  useEffect(() => {
    if (tenant) clearGuestLoadRetryGuard();
  }, [tenant]);

  // Only client-side navigation can reach an alias without a document request.
  // Leave the SPA, rather than silently updating its history after a 200.
  // Direct document requests to an old address receive HTTP 301 on the server.
  useEffect(() => {
    if (!tenant || !slug || tenant.slug === slug) return;
    const rest = location.startsWith(`/${slug}`) ? location.slice(slug.length + 1) : "";
    window.location.replace(`/${tenant.slug}${rest}${window.location.search}`);
  }, [tenant, slug, location]);

  // The initial HTML already has this tenant's manifest. Keep it synchronized
  // with client-side navigation; never expose the platform manifest on a guest
  // route, including while the tenant fetch is pending or has failed.
  useEffect(() => {
    if (!slug) return;
    const base = (import.meta.env.BASE_URL || "/");
    let link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!link) {
      link = document.createElement("link");
      link.rel = "manifest";
      document.head.appendChild(link);
    }
    // Language rides along: the installed app must open in the guest's language.
    const langQ = lang && lang !== "sl" ? `?lang=${encodeURIComponent(lang)}` : "";
    link.href = `${base}api/public/tenants/${encodeURIComponent(slug)}/manifest.webmanifest${langQ}`;
    let touch = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    if (!touch) {
      touch = document.createElement("link");
      touch.rel = "apple-touch-icon";
      document.head.appendChild(touch);
    }
    touch.sizes = "180x180";
    touch.href = `${base}brand/ikona-smart360-180.png?v=faceted-1`;

    const upsertMeta = (name: string, content: string) => {
      let meta = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
      if (!meta) {
        meta = document.createElement("meta");
        meta.name = name;
        document.head.appendChild(meta);
      }
      meta.content = content;
    };
    if (tenant && tenant.slug === slug) {
      upsertMeta("apple-mobile-web-app-title", tenant.name);
      upsertMeta("application-name", tenant.name);
      document.title = tenant.name;
    } else {
      // A stale tenant from a prior route must never label this installation.
      document.querySelector('meta[name="apple-mobile-web-app-title"]')?.remove();
      document.querySelector('meta[name="application-name"]')?.remove();
      document.title = "Vodnik za goste";
    }
    upsertMeta("theme-color", "#121A14");
    return () => {
      // A switch between guests must not briefly expose the admin start_url.
      // Only platform/admin routes can restore the platform installation.
      const path = window.location.pathname;
      if (path === "/admin" || path.startsWith("/admin/") ||
          ["/portal/", "/pogoji", "/povprasevanje", "/zasebnost", "/__living-guide/"].some((prefix) => path.startsWith(prefix)) ||
          path === "/" && (window.location.hostname === "smart360.info" ||
            /(^localhost$|^127\.|\.replit\.dev$|\.replit\.app$|\.repl\.co$)/.test(window.location.hostname))) {
        link.href = `${base}manifest.webmanifest`;
        upsertMeta("apple-mobile-web-app-title", "Smart360");
        upsertMeta("application-name", "Smart360");
        document.title = "Smart360";
      } else {
        link.remove();
        document.querySelector('meta[name="apple-mobile-web-app-title"]')?.remove();
        document.querySelector('meta[name="application-name"]')?.remove();
      }
    };
  }, [tenant, slug, lang]);

  // Unknown slug → the app's own 404 with a way back. NEVER a default tenant.
  if (isError) {
    const status = (error as { status?: unknown } | null)?.status;
    if (status !== 404) return <GuestLoadRecovery lang={lang} />;
    return (
      <div style={{ minHeight: "100dvh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "12px", fontFamily: "Jost, system-ui, sans-serif", textAlign: "center", padding: "24px" }}>
        <h1 style={{ fontSize: "22px", fontWeight: 700, margin: 0 }}>Namestitev ni najdena</h1>
        <p style={{ margin: 0, color: "#555" }}>Naslov ne obstaja ali pa nastanitev ni objavljena.</p>
        <a href="https://smart360.info" style={{ color: "#14201F", fontWeight: 700 }}>smart360.info</a>
      </div>
    );
  }

  return (
    <>
      {!isLivingGuideMode && <IconSprite />}
      {tenant ? (
        /* Namizni zaslon: en sam ovoj okoli VSEH plasti gostujoče aplikacije.
           Na telefonu .frame ne nosi nobenih slogov; na širokem zaslonu ga
           temi postavita v 430 px stolpec (transform ustvari containing block
           za vse fixed prekrivke, da ostanejo znotraj stolpca). Vse, kar bi se
           sicer dodajalo na document.body, mora v #frame. */
        <div className="frame notranslate" id="frame" translate="no">
          {isPreview && window.self === window.top && (
            <>
              <style>{`
                .preview-back{position:fixed;top:calc(64px + env(safe-area-inset-top,0px));left:12px;z-index:9999;height:40px;display:inline-flex;align-items:center;gap:8px;padding:0 16px;border-radius:999px;background:#14201F;color:#fff;font:700 13px/1 Jost,system-ui,sans-serif;text-decoration:none;box-shadow:0 4px 0 #0A1211;}
                .preview-back:active{transform:translateY(4px);box-shadow:0 0 0 #0A1211;}
              `}</style>
              <a href="/admin" className="preview-back" onClick={(event) => {
                // One step back to where the operator came from (e.g. the guide editor), not the dashboard.
                let fromAdmin = false;
                try { fromAdmin = new URL(document.referrer).origin === window.location.origin && new URL(document.referrer).pathname.startsWith("/admin"); } catch { /* no referrer */ }
                if (fromAdmin && window.history.length > 1) { event.preventDefault(); window.history.back(); }
              }}>← Administracija</a>
            </>
          )}
          {children}
        </div>
      ) : null}
    </>
  );
}
