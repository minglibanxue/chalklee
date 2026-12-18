import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";
import { ChalkLeeTextColorPalette, type ChalkLeeColorScheme } from "./toolbarControls";

const EDGE = 8;

/**
 * A style's color in the properties: a swatch showing it, opening the toolbar's own palette beside it rather than the
 * system's color window, so a heading's color is chosen from the same colors as the text's. `auto` names the choice of
 * none (自动, 无); without it the color must have one.
 */
export function ChalkLeeStyleColor({ label, value, shown = null, auto, reset = auto ?? null, prefix, scheme = null, disabled = false, onChange }: {
  label: string;
  value: string | null;
  auto?: string;
  /** The colour drawn while none is chosen, as the template gives it: the swatch shows it, and the palette marks none. */
  shown?: string | null;
  /** What choosing none is called in the palette, where that is not what the button says; null offers no such choice. */
  reset?: string | null;
  /** Drawn before the colour, as the toolbar's letter is. */
  prefix?: ReactNode;
  /** Several colours offered as one choice first; while taken, the button shows them and their name. */
  scheme?: ChalkLeeColorScheme | null;
  disabled?: boolean;
  onChange(color: string | null): void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = popover.current, anchor = button.current;
    if (!open || !element || !anchor) return;
    element.popover = "manual";
    element.showPopover?.();
    const at = anchor.getBoundingClientRect(), size = element.getBoundingClientRect();
    const below = at.bottom + 6 + size.height <= window.innerHeight - EDGE;
    element.style.top = `${Math.max(EDGE, below ? at.bottom + 6 : at.top - 6 - size.height)}px`;
    element.style.left = `${Math.max(EDGE, Math.min(window.innerWidth - EDGE - size.width, at.right - size.width))}px`;
    return () => { if (element.matches?.(":popover-open")) element.hidePopover(); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!popover.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [open]);
  const drawn = scheme?.on ? scheme.swatch : value ?? shown;
  return <>
    <button ref={button} type="button" className="chalklee-style-swatch" aria-label={label} aria-expanded={open}
      data-empty={drawn ? undefined : ""} style={drawn ? { "--chalklee-swatch": drawn } as CSSProperties : undefined} disabled={disabled}
      onMouseDown={event => event.preventDefault()} onClick={() => setOpen(now => !now)}>
      {prefix}<span aria-hidden="true" />{scheme?.on ? <em>{scheme.label}</em> : drawn ? null : <em>{auto ?? "无"}</em>}<ChevronDown size={12} aria-hidden="true" />
    </button>
    {open ? createPortal(<div ref={popover} className="chalklee-style-color-popover"
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); button.current?.focus(); } }}>
      <ChalkLeeTextColorPalette current={scheme?.on ? null : value} resetLabel={reset}
        scheme={scheme && { ...scheme, onPick: () => { scheme.onPick(); setOpen(false); } }}
        onPick={color => { onChange(color); setOpen(false); }} />
    </div>, document.body) : null}
  </>;
}
