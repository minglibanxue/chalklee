import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChalkLeeLayout } from "../../../shared/document/layouts";
import { SettingsSwitch } from "../settings/settingsControls";

const NAME_LIMIT = 40;

/**
 * 存为模板：这份文档现在的样子存成一套模板，标题、正文、题的样式、盒子、题号、页眉页脚都一起存下来，以后新建
 * 或换模板时就能选它。名字由老师起；同名就是替换那一套，模板库里其它文档在模板里再点一下才会换上新样子。
 * 打开“带上文档内容”时连段落一起存，用它新建的文档从这些内容开始。
 */
export function ChalkLeeSaveTemplateDialog({ layout, contentLayout, onSaved, onClose }: {
  /** The document's look as it is now, under the name suggested for it. */
  layout: ChalkLeeLayout;
  /** The same look with the document's words in it, for a template new documents are laid out with. */
  contentLayout?: ChalkLeeLayout;
  onSaved(name: string): void;
  onClose(): void;
}) {
  const [name, setName] = useState(() => (layout.name || "我的模板").slice(0, NAME_LIMIT));
  const [withContent, setWithContent] = useState(false);
  const [names, setNames] = useState<ReadonlySet<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const panel = useRef<HTMLFormElement>(null);

  useEffect(() => {
    panel.current?.focus();
    const input = panel.current?.querySelector("input");
    input?.focus();
    // 名字整段选中，一打字就换掉；测试环境里的输入框没有这个动作。
    input?.select?.();
  }, []);
  useEffect(() => {
    let live = true;
    window.chalkLee.listLayouts().then(items => { if (live) setNames(new Set(items.map(item => item.name))); })
      .catch(() => { if (live) setNames(new Set()); });
    return () => { live = false; };
  }, []);

  const cleaned = name.replace(/\s+/g, " ").trim();
  const taken = Boolean(cleaned && names?.has(cleaned));
  const problem = !cleaned ? "给模板起一个名字。" : cleaned.length > NAME_LIMIT ? `名字不超过 ${NAME_LIMIT} 个字。` : "";

  const save = async () => {
    if (busy || problem) return;
    setBusy(true);
    setError("");
    try {
      // 连内容存下时，新建的文档照这份的段落摆好；不带内容时只留下样子。
      const kept = withContent && contentLayout ? contentLayout : layout;
      await window.chalkLee.saveLayout({ ...kept, name: cleaned, ...(kept.design ? { design: { ...kept.design, name: cleaned } } : {}) });
      setBusy(false);
      onSaved(cleaned);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "没能保存模板，请重试。");
      setBusy(false);
    }
  };

  return createPortal(<div className="chalklee-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <form ref={panel} className="chalklee-save-template" role="dialog" aria-modal="true" aria-label="存为模板" tabIndex={-1}
      onSubmit={event => { event.preventDefault(); void save(); }}
      onKeyDown={event => { event.stopPropagation(); if (event.key === "Escape") onClose(); }}>
      <header>
        <h2>存为模板</h2>
        <button type="button" className="chalklee-save-template-close" aria-label="关闭" title="关闭" onClick={onClose}><X size={15} /></button>
      </header>
      <label className="chalklee-save-template-name">
        <span>模板名称</span>
        <input value={name} maxLength={NAME_LIMIT} aria-label="模板名称" aria-invalid={Boolean(problem) || undefined} onChange={event => setName(event.target.value)} />
      </label>
      {problem || taken ? <p className="chalklee-save-template-hint" role="status">
        {problem || `已有同名模板“${cleaned}”，保存会替换它`}
      </p> : null}
      {contentLayout ? <div className="chalklee-save-template-content">
        <div className="chalklee-save-template-content-row">
          <span>带上文档内容</span>
          <SettingsSwitch label="带上文档内容" checked={withContent} onChange={setWithContent} />
        </div>
        <small>用这套模板新建的文档从这些内容开始</small>
      </div> : null}
      {error ? <p className="chalklee-save-template-error" role="alert">{error}</p> : null}
      <footer>
        <button type="button" onClick={onClose}>取消</button>
        <button type="submit" className="is-primary" disabled={Boolean(problem) || busy}>{busy ? "正在保存" : taken ? "替换" : "保存"}</button>
      </footer>
    </form>
  </div>, document.body);
}
