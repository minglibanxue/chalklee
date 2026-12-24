import { Check } from "lucide-react";
import { useCallback, useEffect, useRef, type CSSProperties } from "react";
import { CHALKLEE_PALETTES, chalkLeeCustomPalette, chalkLeeCustomPaletteColours, type ChalkLeePalette } from "../../../shared/document/palettes";
import { useLookHover } from "./ChalkLeeLayoutGallery";
import { ChalkLeeStyleColor } from "./ChalkLeeStyleColor";

type Swatch = { primary: string; secondary: string };

/**
 * 配色: the whole look in other colours, one click apart from the template it is drawn in. Each swatch shows the two
 * colours a look uses; pointing at one shows the paper in it. The first is what the template came with. 主色 and 辅色
 * show the two the paper is in, and either can be any colour, the other staying as it is.
 */
export function ChalkLeePalettes({ palette, palettes = CHALKLEE_PALETTES, native, current = null, onPreview, onPick }: {
  /** The colours chosen; null for the template's own. */
  palette: ChalkLeePalette | null;
  /** The preset palettes tailored to the active template; defaults to the general editorial suite. */
  palettes?: readonly ChalkLeePalette[];
  /** The template's own two colours; null for a look in no template, which has none to go back to. */
  native: Swatch | null;
  /** The two the paper is in, where it is in neither a palette nor a template's own. */
  current?: Swatch | null;
  /** `undefined` shows the paper as it is. */
  onPreview(palette: ChalkLeePalette | null | undefined): void;
  onPick(palette: ChalkLeePalette | null): void;
}) {
  const preview = useRef(onPreview);
  preview.current = onPreview;
  // A look not chosen is `null` to the hover; what is pointed at travels boxed, as 模板原色 is itself null.
  const hover = useLookHover(useCallback((shown: { palette: ChalkLeePalette | null } | null) => preview.current(shown ? shown.palette : undefined), []));
  useEffect(() => () => preview.current(undefined), []);
  // A template drawn in one of the palettes shows it once, as its own.
  const isNative = (item: ChalkLeePalette) => Boolean(native && item.primary.strong === native.primary && item.secondary.strong === native.secondary);
  const chosen = chalkLeeCustomPaletteColours(palette?.id);
  const shown = palette ? { primary: palette.primary.strong, secondary: palette.secondary.strong } : native ?? current;
  // One changed, the other kept: as chosen, as drawn, or, for a colour of the teacher's own alone, its deeper shade.
  const pickPrimary = (color: string | null) => {
    if (!color) return;
    const second = chosen ? chosen.secondary : shown?.secondary ?? null;
    onPick(chalkLeeCustomPalette(second ? `${color}-${second}` : color));
  };
  const pickSecondary = (color: string | null) => {
    const first = chosen?.primary ?? shown?.primary;
    if (color && first) onPick(chalkLeeCustomPalette(`${first}-${color}`));
  };
  const swatch = (key: string, name: string, colours: Swatch, value: ChalkLeePalette | null, pressed: boolean) => (
    <button key={key} type="button" className="chalklee-palette-swatch" aria-label={name} title={name} aria-pressed={pressed}
      style={{ "--palette-primary": colours.primary, "--palette-secondary": colours.secondary } as CSSProperties}
      onMouseDown={event => event.preventDefault()}
      onMouseEnter={() => hover.enter({ palette: value })} onMouseLeave={hover.leave}
      onFocus={event => { if (event.currentTarget.matches(":focus-visible")) hover.enter({ palette: value }); }} onBlur={hover.leave}
      onClick={() => { hover.cancel(); if (!pressed) onPick(value); }}>
      <span className="chalklee-palette-dot" aria-hidden="true">{pressed ? <Check size={12} strokeWidth={3} /> : null}</span>
    </button>
  );
  return <div className="chalklee-palettes" role="group" aria-label="配色">
    <div className="chalklee-palettes-head">
      <span>配色</span>
      <span className="chalklee-palettes-own">
        <ChalkLeeStyleColor label="主色" prefix="主色" value={chosen?.primary ?? null} shown={shown?.primary ?? null} reset={null} onChange={pickPrimary} />
        <ChalkLeeStyleColor label="辅色" prefix="辅色" value={chosen?.secondary ?? null} shown={shown?.secondary ?? null} reset={null}
          disabled={!shown} onChange={pickSecondary} />
      </span>
    </div>
    <div className="chalklee-palettes-row">
      {native ? swatch("native", "模板原色", native, null, !palette || isNative(palette)) : null}
      {palettes.filter(item => !isNative(item)).map(item => swatch(item.id, item.name, { primary: item.primary.strong, secondary: item.secondary.strong }, item, palette?.id === item.id))}
    </div>
  </div>;
}
