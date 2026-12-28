import { Ellipsis, PencilLine, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { CHALKLEE_BOX_STYLE_NAME_LIMIT } from "../../../shared/document/boxStyleCheck";
import { partStyleGroup, samePartStyle, type PartStyle, type SavedPartStyle } from "../../../shared/document/savedPartStyle";
import { AppContextMenu } from "../ui/AppContextMenu";

export interface PartShelf {
  name: string;
  style: PartStyle;
  accepts?(style: PartStyle): boolean;
  draw(style: PartStyle): ReactNode;
  pick(style: PartStyle): void;
}

export function SavedLookTile({ name, current, onPick, onRename, onDelete, children }: {
  name: string; current: boolean; onPick(): void; onRename(name: string): void; onDelete(): void; children: ReactNode;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const open = (button: HTMLElement) => {
    const rect = button.getBoundingClientRect();
    setMenu({ x: rect.left, y: rect.bottom + 2 });
  };
  return <div className="chalklee-box-style-thumb-cell">
    <button type="button" className="chalklee-box-style-thumb" title={name} aria-pressed={current} onClick={onPick}
      onContextMenu={event => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY }); }}
      onKeyDown={event => {
        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) { event.preventDefault(); open(event.currentTarget); }
      }}>
      {children}
      {editing ? null : <small>{name}</small>}
    </button>
    {editing ? <input className="chalklee-box-style-rename" aria-label="样式名称" autoFocus defaultValue={name} maxLength={CHALKLEE_BOX_STYLE_NAME_LIMIT}
      onFocus={event => event.currentTarget.select()}
      onBlur={event => { setEditing(false); if (event.currentTarget.value.trim() !== name) onRename(event.currentTarget.value); }}
      onKeyDown={event => {
        if (event.key !== "Escape" && event.key !== "Enter") return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Escape") event.currentTarget.value = name;
        event.currentTarget.blur();
      }} /> : <button type="button" className="chalklee-box-style-thumb-more" aria-label={`${name}的操作`} title="更多操作"
        onClick={event => open(event.currentTarget)}><Ellipsis size={12} /></button>}
    {menu ? <AppContextMenu {...menu} label={`${name}的操作`} onClose={() => setMenu(null)} items={[
      { value: "rename", label: "改名", icon: <PencilLine size={14} />, onSelect: () => setEditing(true) },
      { value: "delete", label: "删除", icon: <Trash2 size={14} />, tone: "danger", onSelect: onDelete }
    ]} /> : null}
  </div>;
}

export function usePartShelf(shelf?: PartShelf) {
  const [saved, setSaved] = useState<SavedPartStyle[] | null>(null);
  const [error, setError] = useState("");
  const enabled = Boolean(shelf);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    window.chalkLee?.listPartStyles?.().then(items => { if (active) setSaved(items); })
      .catch(() => { if (active) setError("无法读取我的样式"); });
    return () => { active = false; };
  }, [enabled]);
  if (!shelf || !saved) return { tiles: [], error };
  const { style, name, draw, pick, accepts } = shelf;
  const items = saved.filter(item => partStyleGroup(item.style) === partStyleGroup(style) && (!accepts || accepts(item.style))).reverse();
  const current = items.find(item => samePartStyle(item.style, style));
  const change = (request: Promise<SavedPartStyle[]>) => {
    setError("");
    void request.then(setSaved).catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
  };
  const tiles = items.map(item => <SavedLookTile key={item.id} name={item.name} current={item === current}
    onPick={() => { if (item !== current) pick(structuredClone(item.style)); }}
    onRename={next => change(window.chalkLee.renamePartStyle(item.id, next))}
    onDelete={() => change(window.chalkLee.deletePartStyle(item.id))}>{draw(item.style)}</SavedLookTile>);
  const save = () => change(window.chalkLee.savePartStyle({ name: `我的${name}`, style }));
  return { tiles, current, error, save: current ? undefined : save };
}
