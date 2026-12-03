import { PencilRuler } from "lucide-react";
import { createContext } from "react";
import type { ChalkLeeDocument } from "@chalklee/format";
import { CHALKLEE_BUILTIN_LAYOUTS, chalkLeeLayoutFromDocument, type ChalkLeeLayout } from "../../../shared/document/layouts";

/**
 * A layout's sample paper, open in a tab of its own: kept in memory and saved back into the layout, never to a file.
 * A built-in layout stays the app's: its sample saves into a copy of the teacher's on the first save.
 */
export interface ChalkLeeLayoutSample {
  name: string;
  builtIn: boolean;
}

/** Sample tabs are named by this, so no workspace file can be taken for one. */
export const LAYOUT_SAMPLE_PREFIX = "chalklee:layout-sample/";
export const isLayoutSamplePath = (path: string) => path.startsWith(LAYOUT_SAMPLE_PREFIX);

/** Opens a layout's sample paper, and names its tab after the layout it now saves into; absent where there are no tabs. */
export const LayoutSampleContext = createContext<{
  open(layout: ChalkLeeLayout, builtIn: boolean): void;
  saved(path: string, sample: ChalkLeeLayoutSample): void;
} | null>(null);

const NAME_LIMIT = 40;

/** Where the sample's look goes: the layout itself, or for a built-in one a copy named “蓝绿 副本”. Returns where it went. */
export async function saveChalkLeeLayoutSample(document: ChalkLeeDocument, sample: ChalkLeeLayoutSample): Promise<ChalkLeeLayoutSample> {
  let name = sample.name;
  if (sample.builtIn) {
    const taken = new Set([...CHALKLEE_BUILTIN_LAYOUTS, ...await window.chalkLee.listLayouts()].map(layout => layout.name));
    const base = `${sample.name.slice(0, NAME_LIMIT - 3)} 副本`;
    name = base;
    for (let index = 2; taken.has(name); index++) name = `${base.slice(0, NAME_LIMIT - 4)}（${index}）`;
  }
  const layout = chalkLeeLayoutFromDocument(document, name);
  await window.chalkLee.saveLayout(layout);
  return { name, builtIn: false };
}

/** Above the sample paper: what it is, and the button that saves it back. */
export function LayoutSampleBanner({ sample, saving, dirty, onSave }: { sample: ChalkLeeLayoutSample; saving: boolean; dirty: boolean; onSave(): void }) {
  return (
    <div className="source-conversion-banner chalklee-layout-sample-banner" aria-label="版式样张">
      <span className="source-conversion-symbol" aria-hidden="true"><PencilRuler size={18} /></span>
      <div className="source-conversion-copy" role="status">
        <strong>{sample.builtIn ? `“${sample.name}”版式的样张` : `“${sample.name}”的样张`}</strong>
        <span className="source-conversion-detail"><span>{sample.builtIn
          ? "改好后存成我的版式，内置版式保持原样"
          : "改的是版式的样子，文字只用来展示，不会保存"}</span></span>
      </div>
      <div className="source-conversion-actions">
        <button type="button" className="primary" disabled={saving || !dirty} onClick={onSave}>{sample.builtIn ? "存成我的版式" : "存回版式"}</button>
      </div>
    </div>
  );
}
