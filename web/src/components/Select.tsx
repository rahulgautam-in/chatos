import { Check, ChevronDown, Search } from "lucide-react";
import { Children, Fragment, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { clsx as cx } from "clsx";

type Opt = { value: string; label: ReactNode; text: string; disabled?: boolean };

const textOf = (n: ReactNode): string => Children.toArray(n).map((c) => (isValidElement<{ children?: ReactNode }>(c) ? textOf(c.props.children) : String(c))).join("");

// Reads <option> children, so callers keep the familiar <Select><option/></Select> shape.
function readOptions(children: ReactNode): Opt[] {
  const out: Opt[] = [];
  Children.forEach(children, (c) => {
    if (!isValidElement<{ value?: string | number; children?: ReactNode; disabled?: boolean }>(c)) return;
    if (c.type === Fragment) return void out.push(...readOptions(c.props.children));
    const text = textOf(c.props.children);
    out.push({ value: String(c.props.value ?? text), label: c.props.children, text, disabled: c.props.disabled });
  });
  return out;
}

type Props = {
  value?: string | number | null;
  onChange?: (e: ChangeEvent<HTMLSelectElement>) => void;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  placeholder?: string;
  title?: string;
  size?: "sm" | "md";
  "aria-label"?: string;
};

// Themed dropdown: keyboard friendly, opens above other content, and searchable when the list is long.
export function Select({ value, onChange, children, className, disabled, placeholder = "Choose", title, size = "md", "aria-label": ariaLabel }: Props) {
  const options = useMemo(() => readOptions(children), [children]);
  const current = options.find((o) => o.value === String(value ?? ""));
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; max: number }>();
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ s: "", t: 0 });
  const id = useId();
  const searchable = options.length > 9;
  const shown = q ? options.filter((o) => o.text.toLowerCase().includes(q.toLowerCase())) : options;

  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 220 && above > below;
    const width = Math.min(Math.max(r.width, 180), window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    setPos({ left, width, max: Math.min(320, up ? above : below), ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }) });
  };
  const show = () => {
    if (disabled) return;
    setQ("");
    setActive(Math.max(0, options.findIndex((o) => o.value === String(value ?? ""))));
    place();
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) btn.current?.focus();
  };
  const pick = (o?: Opt) => {
    if (!o || o.disabled) return;
    close();
    if (o.value !== String(value ?? "")) onChange?.({ target: { value: o.value }, currentTarget: { value: o.value } } as ChangeEvent<HTMLSelectElement>);
  };

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !list.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node) && setOpen(false);
    const move = (e: Event) => !list.current?.contains(e.target as Node) && place();
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("scroll", move, true);
    window.addEventListener("resize", move);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("scroll", move, true);
      window.removeEventListener("resize", move);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (open) list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const step = (from: number, by: number) => {
    for (let i = from + by; i >= 0 && i < shown.length; i += by) if (!shown[i].disabled) return i;
    return from;
  };
  const onKey = (e: KeyboardEvent) => {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        show();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      close();
    } else if (e.key === "Tab") setOpen(false);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => step(a, e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      setActive(e.key === "Home" ? step(-1, 1) : step(shown.length, -1));
    } else if (e.key === "Enter" || (e.key === " " && !searchable)) {
      e.preventDefault();
      pick(shown[active]);
    } else if (!searchable && e.key.length === 1) {
      const now = Date.now();
      typed.current = { s: now - typed.current.t > 700 ? e.key : typed.current.s + e.key, t: now };
      const hit = options.findIndex((o) => !o.disabled && o.text.toLowerCase().startsWith(typed.current.s.toLowerCase()));
      if (hit >= 0) setActive(hit);
    }
  };

  return (
    <div className={cx("relative", className)}>
      <button
        ref={btn}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open && !searchable ? `${id}-${active}` : undefined}
        aria-label={ariaLabel}
        title={title}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={onKey}
        className={cx(
          "flex w-full items-center justify-between gap-2 rounded-xl border bg-panel-2 text-left text-fg outline-none transition hover:border-line-2 focus-visible:border-brand/60 focus-visible:ring-4 focus-visible:ring-brand/15 disabled:pointer-events-none disabled:opacity-60",
          size === "sm" ? "h-8 px-2.5 text-[13px]" : "h-10 px-3.5 text-sm",
          open ? "border-brand/60" : "border-line",
        )}
      >
        <span className={cx("min-w-0 truncate", !current && "text-faint")}>{current ? current.label : placeholder}</span>
        <ChevronDown className={cx("size-4 shrink-0 text-muted transition-transform", open && "rotate-180")} />
      </button>
      {open &&
        pos &&
        createPortal(
          <div ref={list} style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.max }} className="fixed z-[70] flex flex-col overflow-hidden rounded-xl border border-line-2 bg-panel shadow-2xl animate-in">
            {searchable && (
              <div className="flex items-center gap-2 border-b border-line px-3">
                <Search className="size-3.5 shrink-0 text-faint" />
                <input
                  autoFocus
                  value={q}
                  onChange={(e) => {
                    setQ(e.target.value);
                    setActive(0);
                  }}
                  onKeyDown={onKey}
                  placeholder="Search"
                  aria-label="Search options"
                  aria-controls={id}
                  aria-activedescendant={`${id}-${active}`}
                  className="h-9 w-full bg-transparent text-[13px] outline-none placeholder:text-faint"
                />
              </div>
            )}
            <div id={id} role="listbox" className="scroll-thin overflow-y-auto p-1">
              {shown.map((o, i) => {
                const on = o.value === String(value ?? "");
                return (
                  <div
                    key={`${o.value}-${i}`}
                    id={`${id}-${i}`}
                    data-i={i}
                    role="option"
                    aria-selected={on}
                    aria-disabled={o.disabled}
                    onPointerMove={() => !o.disabled && setActive(i)}
                    onClick={() => pick(o)}
                    className={cx("flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[13px]", o.disabled ? "cursor-not-allowed text-faint" : i === active ? "bg-fg/8 text-fg" : on ? "text-fg" : "text-muted")}
                  >
                    <span className="min-w-0 break-words">{o.label}</span>
                    {on && <Check className="size-3.5 shrink-0" />}
                  </div>
                );
              })}
              {!shown.length && <div className="px-2.5 py-3 text-center text-[13px] text-faint">Nothing found</div>}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
