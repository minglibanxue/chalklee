import { ChevronDown, ChevronUp } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { regionProvince } from "../../../shared/questionBank/regions";
import type { QuestionBankCount } from "../../../shared/questionBank/search";
import { foldLibraryFilterRow, type LibraryFilterFold } from "./libraryFilterFold";

export interface LibraryFilterOption { key: string; label: string; count?: number; on: boolean; disabled: boolean }

export interface LibraryFilterRowProps {
  /** Names the row in the remembered choice of which long rows show all their values. */
  id: string;
  name: string;
  options: readonly LibraryFilterOption[];
  /** Picks a value by its key, or null for 全部. */
  onPick(key: string | null): void;
  hint?: ReactNode;
}

const UNFOLDED_KEY = "chalklee.question-library.unfolded-filters";

function loadUnfolded(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(UNFOLDED_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  } catch { return []; }
}

/** One row of the library's attribute filters: 全部, then the values on one line, with 更多 when they do not fit. */
export function LibraryFilterRow({ id, name, options, onPick, hint }: LibraryFilterRowProps) {
  // Whether a long row shows all its values, remembered on this computer.
  const [unfolded, setUnfolded] = useState(() => loadUnfolded().includes(id));
  const unfold = (next: boolean) => {
    setUnfolded(next);
    const others = loadUnfolded().filter(other => other !== id);
    try { localStorage.setItem(UNFOLDED_KEY, JSON.stringify(next ? [...others, id] : others)); } catch { /* Preference only. */ }
  };
  const optionsRef = useRef<HTMLDivElement>(null);
  const [fold, setFold] = useState<LibraryFilterFold>({ folds: false, shown: options.length, pinned: false });
  const chosen = options.findIndex(option => option.on);
  const shape = options.map(option => `${option.label}\u0001${option.count}`).join("\u0000");
  useLayoutEffect(() => {
    const box = optionsRef.current;
    if (!box) return;
    const width = (element: Element | null) => element?.getBoundingClientRect().width ?? 0;
    const measure = () => {
      const values = [...box.querySelectorAll(":scope > [data-filter-value]")].map(width);
      const more = box.querySelector(":scope > .question-library-filter-more");
      // A pixel spare keeps rounding from pushing 更多 off the line.
      const next = foldLibraryFilterRow(width(box) - 1, width(box.querySelector(":scope > .is-all")), values,
        parseFloat(getComputedStyle(box).columnGap) || 0, more ? width(more) : 52, chosen);
      setFold(current => current.folds === next.folds && current.shown === next.shown && current.pinned === next.pinned ? current : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    for (const child of box.children) observer.observe(child);
    return () => observer.disconnect();
  }, [shape, chosen]);

  const folded = fold.folds && !unfolded;
  return (
    <div className="question-library-filter" role="group" aria-label={name}>
      <span className="question-library-filter-name">{name}</span>
      <div ref={optionsRef} className={`question-library-filter-options${folded ? " is-folded" : ""}`}>
        <button type="button" className="question-library-option is-all" aria-pressed={chosen < 0} onClick={() => onPick(null)}>全部</button>
        {options.map((option, index) => {
          const hidden = folded && index >= fold.shown && !(fold.pinned && index === chosen);
          const pinned = folded && fold.pinned && index === chosen;
          return (
            <button key={option.key} type="button" data-filter-value=""
              className={`question-library-option${hidden ? " is-hidden" : pinned ? " is-pinned" : ""}`}
              aria-pressed={option.on} aria-hidden={hidden || undefined} tabIndex={hidden ? -1 : undefined}
              disabled={!option.on && option.disabled} onClick={() => onPick(option.on ? null : option.key)}>
              {option.label}{option.count != null && <em>{option.count}</em>}
            </button>
          );
        })}
        {hint}
        {fold.folds ? (
          <button type="button" className="question-library-filter-more" aria-expanded={unfolded} aria-label={unfolded ? `收起${name}` : `更多${name}`} onClick={() => unfold(!unfolded)}>
            <span>{unfolded ? "收起" : "更多"}</span>
            {unfolded ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** One condition. Clearing just its city keeps the province, changing provinces drops the old city. */
export function LibraryRegionRows({ regions, value, onPick }: {
  regions?: readonly QuestionBankCount[];
  value: string | null;
  onPick(region: string | null): void;
}) {
  if (!regions?.length) return null;
  const province = value && regionProvince(value);
  const provinces = regions.filter(entry => !entry.value.includes("/"));
  const cities = province ? regions.filter(entry => entry.value.startsWith(province + "/")) : [];
  return <>
    <LibraryFilterRow id="region" name="地区" options={provinces.map(entry => ({
      key: entry.value, label: entry.value, count: entry.count, on: province === entry.value, disabled: !entry.count
    }))} onPick={onPick} />
    {cities.length ? <LibraryFilterRow id="city" name="城市" options={cities.map(entry => ({
      key: entry.value, label: entry.value.split("/")[1], count: entry.count, on: value === entry.value, disabled: !entry.count
    }))} onPick={picked => onPick(picked ?? province)} /> : null}
  </>;
}
