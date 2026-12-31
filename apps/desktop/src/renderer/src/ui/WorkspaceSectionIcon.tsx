import { Archive, Lightbulb, Split, Star, Sun } from "lucide-react";
import { useId } from "react";

const sectionIcons = { favorites: Star, archive: Archive, skills: Lightbulb };

/** Shade the Lucide glyphs from the same upper corner as the file icons in the tree. */
export function WorkspaceSectionIcon({ section, active = true, size = 15 }: { section: keyof typeof sectionIcons; active?: boolean; size?: number }) {
  const id = useId();
  const Icon = sectionIcons[section];
  return (
    <Icon size={size} className="workspace-section-icon" data-active={active} aria-hidden="true" focusable="false"
      strokeWidth={1.65} stroke={`url(#${id}-edge)`} fill={`url(#${id}-face)`}>
      <defs>
        <linearGradient id={`${id}-edge`} gradientUnits="userSpaceOnUse" x1="6" y1="2" x2="14" y2="22">
          <stop stopColor="var(--icon-accent)" />
          <stop offset="1" stopColor="var(--icon-shade)" />
        </linearGradient>
        <linearGradient id={`${id}-face`} x1=".35" y1="0" x2=".65" y2="1">
          <stop stopColor={active ? "var(--icon-tint)" : "var(--cm-ui-surface-bright)"} />
          <stop offset={active ? .3 : .6} stopColor={active ? "var(--icon-highlight)" : "var(--icon-tint)"} />
          <stop offset="1" stopColor={active ? "var(--icon-solid)" : "var(--icon-highlight)"} />
        </linearGradient>
      </defs>
      {section === "skills" && <>
        {/* Crop Lucide's fork to the filament and its sun to the three upper rays. */}
        <Split className="skill-bulb-filament" x={9.5} y={7} width={5} height={8} viewBox="6 6 12 18" strokeWidth={5.5} />
        <Sun x={-2} y={-6} width={28} height={8} viewBox="0 0 24 7" strokeWidth={1.6} transform="rotate(16 12 8)" />
      </>}
    </Icon>
  );
}
