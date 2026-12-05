import { PencilRuler } from "lucide-react";
import { createContext } from "react";
import type { ChalkLeeDocument } from "@chalklee/format";
import { CHALKLEE_BUILTIN_LAYOUTS, chalkLeeLayoutFromDocument, type ChalkLeeLayout } from "../../../shared/document/layouts";

/**
 * A template's sample paper, open in a tab of its own to edit the template: kept in memory and saved back into the
 * template, never to a file. A built-in template stays the app's: its sample saves into the teacher's own copy.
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

/**
 * A template saved from its sample paper, told to the open documents: the one it was opened from follows it when the
 * document went by the template unchanged, and adds its name to `followed` so the sample can say so.
 */
export const CHALKLEE_LAYOUT_SAVED_EVENT = "chalklee:layout-saved";
export interface ChalkLeeLayoutSavedDetail {
  /** The template the sample was editing, before this save. */
  from: ChalkLeeLayoutSample;
  layout: ChalkLeeLayout;
  followed: string[];
}

/** Where the sample's look goes: the layout itself, or for a built-in one a copy named “蓝绿 副本”. Returns where it went. */
export async function saveChalkLeeLayoutSample(document: ChalkLeeDocument, sample: ChalkLeeLayoutSample): Promise<{ sample: ChalkLeeLayoutSample; layout: ChalkLeeLayout }> {
  let name = sample.name;
  const own = await window.chalkLee.listLayouts();
  if (sample.builtIn) {
    const taken = new Set([...CHALKLEE_BUILTIN_LAYOUTS, ...own].map(layout => layout.name));
    const base = `${sample.name.slice(0, NAME_LIMIT - 3)} 副本`;
    name = base;
    for (let index = 2; taken.has(name); index++) name = `${base.slice(0, NAME_LIMIT - 4)}（${index}）`;
  }
  // A template that brought its own body text keeps bringing it, even when set back to the standard one.
  const keepBody = !sample.builtIn && Boolean(own.find(layout => layout.name === sample.name)?.body);
  const layout = chalkLeeLayoutFromDocument(document, name, { keepBody });
  await window.chalkLee.saveLayout(layout);
  return { sample: { name, builtIn: false }, layout };
}

/** The name of a template's editing tab. */
export const layoutSampleTabName = (name: string) => `编辑模板：${name}.chalklee`;

/** Above the sample paper: which template is being edited, and the button that saves it. */
export function LayoutSampleBanner({ sample, saving, dirty, onSave }: { sample: ChalkLeeLayoutSample; saving: boolean; dirty: boolean; onSave(): void }) {
  return (
    <div className="source-conversion-banner chalklee-layout-sample-banner" aria-label="编辑模板">
      <span className="source-conversion-symbol" aria-hidden="true"><PencilRuler size={18} /></span>
      <div className="source-conversion-copy" role="status">
        <strong>{sample.builtIn ? `编辑“${sample.name}”的副本` : `编辑模板“${sample.name}”`}</strong>
        <span className="source-conversion-detail"><span>{sample.builtIn
          ? "内置模板保持原样"
          : "示例内容只用来查看效果，不会保存"}</span></span>
      </div>
      <div className="source-conversion-actions">
        <button type="button" className="primary" disabled={saving || !dirty} onClick={onSave}>{sample.builtIn ? "存为我的模板" : "保存模板"}</button>
      </div>
    </div>
  );
}
