// Brand-scoped URLs: every page lives under /<brand-slug>/..., e.g. /sunny-studio/inbox/123.
// The slug picks the brand, so links can be shared, bookmarked and opened side by side in two tabs.
// Pages keep writing plain paths ("/inbox/123"); the Link / NavLink / useNavigate exported here add the
// current brand's slug for them.
import { createContext, forwardRef, useCallback, useContext, useEffect, useLayoutEffect, type ReactNode } from "react";
import { Link as RRLink, NavLink as RRNavLink, Navigate, useLocation, useNavigate as useRRNavigate, useParams, type LinkProps, type NavLinkProps, type NavigateOptions } from "react-router-dom";
import { setBrand, useBrandId } from "./api";
import { NO_BRAND_SLUG, lastSlug, setLastSlug, slugMap, slugOf, useBrands } from "./brands";
import { Logo } from "../components/Logo";

const SlugCtx = createContext<string>("");
export const useBrandSlug = () => useContext(SlugCtx);

// Paths that are not brand pages and must never get a slug in front.
const GLOBAL = /^\/(login|api|brand|assets|privacy|terms|data-deletion|l|oauth|mcp)(\/|\?|#|$)/;

export function useBrandPath() {
  const slug = useContext(SlugCtx);
  return useCallback((p: string) => (slug && p.startsWith("/") && !GLOBAL.test(p) ? `/${slug}${p === "/" ? "" : p}` : p), [slug]);
}

// The path inside the brand ("/inbox/123"), whatever the slug is.
export function useAppPath(): string {
  const slug = useContext(SlugCtx);
  const { pathname } = useLocation();
  if (slug && (pathname === `/${slug}` || pathname.startsWith(`/${slug}/`))) return pathname.slice(slug.length + 1) || "/";
  return pathname;
}

export function useNavigate() {
  const nav = useRRNavigate();
  const bp = useBrandPath();
  return useCallback(
    (to: string | number, opts?: NavigateOptions) => {
      if (typeof to === "number") void nav(to);
      else void nav(bp(to), opts);
    },
    [nav, bp],
  );
}

export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(props, ref) {
  const bp = useBrandPath();
  return <RRLink ref={ref} {...props} to={typeof props.to === "string" ? bp(props.to) : props.to} />;
});

export const NavLink = forwardRef<HTMLAnchorElement, NavLinkProps>(function NavLink(props, ref) {
  const bp = useBrandPath();
  return <RRNavLink ref={ref} {...props} to={typeof props.to === "string" ? bp(props.to) : props.to} />;
});

// <Navigate> that keeps the current brand's slug.
export function BrandNavigate({ to, replace }: { to: string; replace?: boolean }) {
  return <Navigate to={useBrandPath()(to)} replace={replace} />;
}

export function Splash() {
  return (
    <div className="grid h-full place-items-center">
      <div className="animate-pulse">
        <Logo size={48} />
      </div>
    </div>
  );
}

// Switch to another brand. The URL decides which brand is open, so switching means going to the same page
// under the other brand's slug; BrandScope then points the API at it. A chat, contact or automation of the
// old brand doesn't exist in the new one, so those go to their list instead.
export function useSwitchBrand() {
  const nav = useRRNavigate();
  const path = useAppPath();
  const { brands, current } = useBrands();
  return useCallback(
    (id: string, to?: string) => {
      const b = brands.find((x) => x.id === id);
      if (!b || (b.id === current?.id && !to)) return;
      const m = /^\/(inbox\/comments|inbox|contacts|automations)\/.+/.exec(path);
      const page = to ?? (m ? `/${m[1]}` : path === "/" ? "" : path);
      void nav(`/${slugOf(b, brands)}${page}`);
    },
    [nav, path, brands, current],
  );
}

// Brand id for the slug in the current URL, from the remembered map (used before React even starts,
// so the first API calls already go out for the right brand).
export function brandFromUrl(pathname = location.pathname): string | null {
  const seg = pathname.split("/")[1] ?? "";
  return slugMap()[seg] ?? null;
}

// "/", and old links without a slug ("/inbox/123"): send to the same page of the current brand.
export function BrandRedirect() {
  const loc = useLocation();
  const { ready, current, slug } = useBrands();
  const rest = (loc.pathname === "/" ? "" : loc.pathname) + loc.search + loc.hash;
  const s = lastSlug() ?? (ready ? slug(current) : null);
  if (!s) return <Splash />;
  return <Navigate to={`/${s}${rest}`} replace />;
}

// Wraps every page under /:brand. Resolves the slug to a brand and makes it the brand the API talks
// about before any page renders, so a page never loads the other brand's data.
export function BrandScope({ children }: { children: ReactNode }) {
  const { brand: slug = "" } = useParams();
  const loc = useLocation();
  const { brands, ready, current } = useBrands();
  const apiBrand = useBrandId();
  const id = ready ? brands.find((b) => slugOf(b, brands) === slug)?.id : slugMap()[slug];

  useLayoutEffect(() => {
    if (id && id !== apiBrand) setBrand(id);
  }, [id, apiBrand]);
  useEffect(() => {
    if (id) setLastSlug(slug);
  }, [id, slug]);

  const rest = loc.pathname.slice(slug.length + 1) + loc.search + loc.hash;
  if (!id) {
    if (!ready) return <Splash />;
    // Unknown or old slug: same page, current brand.
    if (brands.length) return <Navigate to={`/${slugOf(current ?? brands[0], brands)}${rest}`} replace />;
    // Nothing connected yet: everything lives under /setup until an Instagram account is connected.
    if (slug !== NO_BRAND_SLUG) return <Navigate to={`/${NO_BRAND_SLUG}${rest}`} replace />;
    return <SlugCtx.Provider value={slug}>{children}</SlugCtx.Provider>;
  }
  if (id !== apiBrand) return null; // one frame: the brand switches in the layout effect above
  return <SlugCtx.Provider value={slug}>{children}</SlugCtx.Provider>;
}
