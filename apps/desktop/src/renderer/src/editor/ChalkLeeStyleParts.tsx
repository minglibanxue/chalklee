import { useState, type ReactNode } from "react";
import { ChalkLeeStyleAsk } from "./ChalkLeeBoxProperties";
import { ChalkLeePartPage } from "./ChalkLeeLookStrip";
import { useChalkLeeInspector, type ChalkLeeInspectorPage } from "./inspectorContext";

/** One part of how a kind looks: 外框, 题号, 文字, 答案解析. */
export interface ChalkLeeStylePart {
  key: string;
  name: string;
  /** Optional short name for the tab. */
  tabLabel?: string;
  /** What it is set to now, 斜标. */
  value?: ReactNode;
  /** Not as the template's style has it. */
  changed?: boolean;
  /** Its choices, rendered directly in-place under the tabs. */
  page: { title: string; content(): ReactNode };
}

const shortTabLabel = (part: ChalkLeeStylePart) =>
  part.tabLabel ?? (part.name === "答案解析" ? "答案与解析" : part.name === "文字和段落" ? "文字" : part.name);

/** Switch between the overall settings and each part without leaving the current kind. */
export function ChalkLeeStyleParts({ parts, label, opened, restore, ask = true, onLeave, overview, children }: {
  parts: readonly ChalkLeeStylePart[];
  /** Null where the kind is in no template's style, so they are parts of nothing. */
  label: string | null;
  /** Retained for caller compatibility. */
  page?: ChalkLeeInspectorPage;
  /** A null key selects the overview. */
  opened?: readonly [string | null, (open: string | null) => void];
  restore?: { name: string; onRestore(): void } | null;
  /** Whether a part can be described to ChalkLee AI. */
  ask?: boolean;
  /** Leaving a part clears any thumbnail hover preview. */
  onLeave?(): void;
  /** Whole styles and other sections already laid out for the 整体 tab. */
  overview?: ReactNode;
  /** Quick settings shown on the 整体 tab (底色, 题间距, 选项排列, 每道另起一页). */
  children?: ReactNode;
}) {
  const { askAssistant } = useChalkLeeInspector();
  const hasOverview = Boolean(overview || children);
  const defaultKey = hasOverview ? null : parts[0]?.key ?? null;
  const own = useState<string | null>(null);
  const [rawOpen, setOpen] = opened ?? own;
  const activeKey = rawOpen ?? defaultKey;
  const switchTo = (next: string | null) => {
    if (next === activeKey) return;
    onLeave?.();
    setOpen(next);
  };

  const shown = parts.find(part => part.key === activeKey) ?? null;
  const tabs: Array<{ key: string | null; label: string; title: string; changed?: boolean }> = [
    ...(hasOverview ? [{ key: null, label: "整体", title: "整体设置" }] : []),
    ...parts.map(part => ({
      key: part.key,
      label: shortTabLabel(part),
      title: `${part.name}${part.value ? `：${part.value}` : ""}${part.changed ? "（已改）" : ""}`,
      changed: part.changed
    }))
  ];

  return <section className="chalklee-inspector-section chalklee-style-parts" aria-label={label ?? "样式"}>
    {restore ? <header>
      <strong>{label ?? "分项调整"}</strong>
      <button type="button" className="chalklee-property-action" onClick={restore.onRestore}>恢复成{restore.name}</button>
    </header> : null}
    <div className="chalklee-part-tabs" role="tablist" aria-label={label ?? "分项调整"}>
      {tabs.map(tab => {
        const selected = tab.key === activeKey;
        return <button key={tab.key ?? "__overview"} type="button" role="tab" aria-selected={selected} title={tab.title}
          onClick={() => switchTo(tab.key)}>
          <span>{tab.label}</span>
          {tab.changed ? <i className="chalklee-part-tab-dot" aria-hidden="true" /> : null}
        </button>;
      })}
    </div>
    <div className="chalklee-style-part-panel" role="tabpanel">
      {shown ? <>
        {ask && askAssistant ? <div className="chalklee-style-detail-ask">
          <ChalkLeeStyleAsk scope={shown.page.title} onAsk={wish => askAssistant(`给${shown.page.title}设计样式：${wish}`)} />
        </div> : null}
        <ChalkLeePartPage.Provider value={true}>{shown.page.content()}</ChalkLeePartPage.Provider>
      </> : <>{overview}{children ? <div className="chalklee-property-card">{children}</div> : null}</>}
    </div>
  </section>;
}
