import { Check, ChevronsUpDown, Plus, Settings2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSwitchBrand } from "../lib/brandRoutes";
import { imageUrl } from "../lib/images";
import { brandName, handle, useBrands, type Brand } from "../lib/brands";
import { compact } from "../lib/format";
import { Avatar, Instagram, InstagramLogo, cx } from "./ui";

type AvatarBrand = Pick<Brand, "picture" | "username" | "name"> & { id?: string; logo?: string | null };

// The brand's profile picture, served by our worker so it never shows an expired Instagram link.
export const brandPicture = (b: AvatarBrand | null | undefined) =>
  b?.logo ? imageUrl(b.logo) : b?.id ? `/api/instagram/accounts/${b.id}/picture?v=${encodeURIComponent((b.picture ?? "").slice(-16))}` : (b?.picture ?? null);

// Instagram profile picture inside the Instagram gradient ring, with the Instagram logo as a corner badge,
// so each brand and its platform are recognisable at a glance.
export function BrandAvatar({ brand, size = 32, ring = true, badge = true, className }: { brand: AvatarBrand | null | undefined; size?: number; ring?: boolean; badge?: boolean; className?: string }) {
  const src = brandPicture(brand);
  const name = brand?.username ?? brand?.name;
  const b = Math.max(12, Math.round(size * 0.42));
  const outer = ring ? size + 5 : size;
  return (
    <span className={cx("relative inline-grid shrink-0 place-items-center rounded-full", ring && "ig-ring", className)} style={{ width: outer, height: outer }}>
      {ring ? (
        <span className="grid place-items-center rounded-full bg-panel" style={{ width: size + 1, height: size + 1 }}>
          <Avatar src={src} name={name} size={size - 1} />
        </span>
      ) : (
        <Avatar src={src} name={name} size={size} />
      )}
      {badge && brand && (
        <span className="absolute grid place-items-center rounded-[30%] bg-panel p-px" style={{ right: -Math.round(b * 0.18), bottom: -Math.round(b * 0.18) }} title="Instagram">
          <InstagramLogo size={b} />
        </span>
      )}
    </span>
  );
}

// Small "for @brand" label used in page headers.
export function BrandChip({ className }: { className?: string }) {
  const { current } = useBrands();
  if (!current) return null;
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full border border-line bg-panel-2 py-0.5 pl-0.5 pr-2.5 align-middle text-[12px] font-medium text-muted", className)}>
      <Avatar src={brandPicture(current)} name={current.username} size={18} />
      <InstagramLogo size={12} />
      {brandName(current)}
    </span>
  );
}

// Brand picker. "sidebar": full row in the sidebar. "icon": avatar only (collapsed sidebar, mobile).
// "bar": pill for the top bar.
export function BrandSwitcher({ variant = "sidebar", align = "left" }: { variant?: "sidebar" | "icon" | "bar"; align?: "left" | "right" }) {
  const { brands, current, ready } = useBrands();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  const switchBrand = useSwitchBrand();
  const others = brands.filter((b) => b.id !== current?.id).reduce((n, b) => n + b.unread, 0);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", k);
    return () => {
      document.removeEventListener("mousedown", h);
      document.removeEventListener("keydown", k);
    };
  }, [open]);

  function choose(b: Brand) {
    setOpen(false);
    switchBrand(b.id);
  }

  if (ready && !brands.length) {
    return (
      <button onClick={() => nav("/settings/instagram")} title="Connect Instagram" className={cx("flex items-center gap-2.5 rounded-xl border border-dashed border-line-2 text-[13px] text-muted hover:border-fg/40 hover:text-fg", variant === "sidebar" ? "h-12 w-full px-3" : "size-9 justify-center")}>
        <Instagram className="size-4 shrink-0" />
        {variant === "sidebar" && "Connect Instagram"}
      </button>
    );
  }

  return (
    <div className={cx("relative", variant === "sidebar" && "w-full")} ref={ref}>
      <button
        onClick={() => setOpen(!open)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={current ? `${brandName(current)} ${handle(current)}` : "Brands"}
        className={cx(
          "relative flex items-center text-left transition-colors",
          variant === "sidebar" && "h-14 w-full gap-2.5 rounded-2xl border border-line bg-panel-2/60 px-2.5 hover:border-line-2 hover:bg-panel-2",
          variant === "bar" && "h-10 gap-2 rounded-full border border-line bg-panel-2/60 py-1 pl-1 pr-3 hover:border-line-2",
          variant === "icon" && "rounded-full p-0.5",
          open && "border-line-2 bg-panel-2",
        )}
      >
        {current ? <BrandAvatar brand={current} size={variant === "sidebar" ? 32 : 28} /> : <span className="size-9 animate-pulse rounded-full bg-panel-3" />}
        {variant !== "icon" && (
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block truncate text-[13.5px] font-semibold">{current ? brandName(current) : "Loading…"}</span>
            {variant === "sidebar" && <span className="block truncate text-[11.5px] text-faint">{handle(current) || " "}</span>}
          </span>
        )}
        {variant !== "icon" && <ChevronsUpDown className="size-4 shrink-0 text-faint" />}
        {others > 0 && <span className={cx("absolute size-2.5 rounded-full bg-fg ring-2 ring-bg", variant === "icon" ? "right-0 top-0" : "left-8 top-1.5")} title="New messages in another brand" />}
      </button>

      {open && (
        <div
          role="listbox"
          className={cx(
            "absolute z-50 mt-2 w-72 overflow-hidden rounded-2xl border border-line-2 bg-panel shadow-2xl shadow-black/40 animate-in",
            align === "right" ? "right-0" : "left-0",
            variant === "icon" && "max-md:fixed max-md:inset-x-3 max-md:top-14 max-md:w-auto",
          )}
        >
          <div className="px-4 pb-1.5 pt-3 text-[11px] font-semibold uppercase tracking-wider text-faint">Your brands</div>
          <div className="max-h-80 space-y-0.5 overflow-y-auto scroll-thin px-1.5 pb-1.5">
            {brands.map((b) => {
              const on = b.id === current?.id;
              return (
                <button key={b.id} role="option" aria-selected={on} onClick={() => choose(b)} className={cx("flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors", on ? "bg-fg/[0.07]" : "hover:bg-fg/[0.04]")}>
                  <BrandAvatar brand={b} size={34} />
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate text-[13.5px] font-semibold">{brandName(b)}</span>
                    <span className="block truncate text-[12px] text-faint">
                      {handle(b)}
                      {b.followers != null && ` · ${compact(b.followers)} followers`}
                    </span>
                  </span>
                  {b.unread > 0 && <span className="rounded-full bg-fg px-1.5 py-px text-[11px] font-semibold text-bg tabular-nums">{b.unread}</span>}
                  {on && <Check className="size-4 shrink-0 text-fg" />}
                </button>
              );
            })}
          </div>
          <div className="border-t border-line p-1.5">
            <button
              onClick={() => {
                setOpen(false);
                nav("/settings/instagram?add=1");
              }}
              className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-[13px] text-muted hover:bg-fg/[0.04] hover:text-fg"
            >
              <span className="grid size-[34px] place-items-center rounded-full border border-dashed border-line-2">
                <Plus className="size-4" />
              </span>
              Connect another Instagram account
            </button>
            <button
              onClick={() => {
                setOpen(false);
                nav("/settings/instagram");
              }}
              className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-[13px] text-muted hover:bg-fg/[0.04] hover:text-fg"
            >
              <span className="grid size-[34px] place-items-center">
                <Settings2 className="size-4" />
              </span>
              Manage brands
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
