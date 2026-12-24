import { CHALKLEE_STANDARD_APPEARANCE } from "@chalklee/format";
import { Check, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CHALKLEE_BUILTIN_LAYOUT_GROUPS, CHALKLEE_BUILTIN_LAYOUTS, CHALKLEE_NO_LAYOUT, chalkLeeBuiltinLayoutGroup, type ChalkLeeLayout } from "../../../shared/document/layouts";
import { ChalkLeeLookSheet } from "../editor/ChalkLeeLayoutGallery";

/**
 * 用模板新建：名字在目录里起好后挑一套模板，挑到的整套样子（标题、盒子、题号、页眉页脚）就是新文档的开场，带内容的
 * 模板还会把它的段落摆好，老师只改字。老师自己的模板排在前面；不要模板的就是普通新建，不在这里挑。
 */
export function ChalkLeeNewDocumentDialog({ name, layouts, onPick, onClose }: {
  /** The name just typed in the tree, so the teacher sees what is being made. */
  name: string;
  /** The templates to choose from: the built-in ones, then the teacher's own. */
  layouts: ChalkLeeLayout[];
  onPick(layout: ChalkLeeLayout): void;
  onClose(): void;
}) {
  const { choices, sections } = useMemo(() => {
    const usable = layouts.filter(layout => layout.name !== CHALKLEE_NO_LAYOUT);
    const builtIn = new Set(CHALKLEE_BUILTIN_LAYOUTS.map(layout => layout.name));
    const mine = usable.filter(layout => !builtIn.has(layout.name)).reverse();
    const shipped = usable.filter(layout => builtIn.has(layout.name));
    const groups: { title: string; items: ChalkLeeLayout[] }[] = [];
    if (mine.length) groups.push({ title: "我的模板", items: mine });
    for (const group of CHALKLEE_BUILTIN_LAYOUT_GROUPS) {
      const items = shipped.filter(layout => chalkLeeBuiltinLayoutGroup(layout.name) === group);
      if (items.length) groups.push({ title: group, items });
    }
    return { choices: groups.flatMap(group => group.items), sections: groups };
  }, [layouts]);
  const [picked, setPicked] = useState<string | undefined>(() => choices[0]?.name);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.focus();
    panel.current?.querySelector<HTMLElement>("[aria-checked='true']")?.focus();
  }, []);
  const chosen = choices.find(layout => layout.name === picked) ?? choices[0];
  const confirm = () => { if (chosen) onPick(chosen); };
  const title = name.replace(/\.chalklee$/i, "");
  return createPortal(<div className="chalklee-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={panel} className="chalklee-new-document" role="dialog" aria-modal="true" aria-label="用模板新建" tabIndex={-1}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Escape") onClose();
        else if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement)) { event.preventDefault(); confirm(); }
      }}>
      <header>
        <h2>用模板新建《{title}》</h2>
        <button type="button" className="chalklee-new-document-close" aria-label="关闭" title="关闭" onClick={onClose}><X size={15} /></button>
      </header>
      <div className="chalklee-new-document-choices" role="radiogroup" aria-label="模板">
        {sections.map(section => (
          <div key={section.title} className="chalklee-new-document-group">
            {sections.length > 1 ? <small>{section.title}</small> : null}
            <div className="chalklee-new-document-group-grid">
              {section.items.map(layout => {
                const active = layout.name === chosen?.name;
                return <button key={layout.name} type="button" role="radio" aria-checked={active}
                  className="chalklee-box-style-thumb chalklee-layout-thumb chalklee-new-document-choice"
                  aria-label={layout.content ? `${layout.name}，带内容` : layout.name}
                  onClick={() => setPicked(layout.name)} onDoubleClick={() => onPick(layout)}>
                  <ChalkLeeLookSheet layout={layout} body={CHALKLEE_STANDARD_APPEARANCE.body} />
                  <small>{layout.name}{layout.content ? <span className="chalklee-layout-default-badge">带内容</span> : null}</small>
                  {active ? <span className="chalklee-new-document-check" aria-hidden="true"><Check size={12} strokeWidth={3} /></span> : null}
                </button>;
              })}
            </div>
          </div>
        ))}
      </div>
      <footer>
        <button type="button" onClick={onClose}>取消</button>
        <button type="button" className="is-primary" disabled={!chosen} onClick={confirm}>新建</button>
      </footer>
    </div>
  </div>, document.body);
}
