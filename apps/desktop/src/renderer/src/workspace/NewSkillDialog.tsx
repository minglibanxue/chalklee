import { useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { SkillDraft } from "../../../shared/skills";
import { workspaceEntryName } from "../../../shared/workspace/names";
import { ImportDialog } from "../conversion/SingleImport";
import { settingsErrorMessage } from "../settings/settingsControls";

const blank: SkillDraft = { name: "", description: "", instructions: "" };
const example: SkillDraft = {
  name: "出课后练习",
  description: "根据本节课的讲义，出一份课后巩固练习。",
  instructions: [
    "1. 从讲义中选出三个重点，每个重点出两道题。",
    "2. 题目由易到难，不照搬讲义里的例题。",
    "3. 答案和解析放在最后，逐题核对计算结果。"
  ].join("\n")
};

export function NewSkillDialog({ onCreate, onClose }: {
  onCreate(draft: SkillDraft): Promise<void>;
  onClose(): void;
}) {
  const [draft, setDraft] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = useRef<HTMLInputElement>(null);
  const description = useRef<HTMLInputElement>(null);
  const instructions = useRef<HTMLTextAreaElement>(null);
  const ready = Boolean(draft.name.trim() && draft.description.trim());
  const empty = !draft.name && !draft.description && !draft.instructions;
  const change = (values: Partial<SkillDraft>) => { setDraft({ ...draft, ...values }); setError(""); };

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    try {
      workspaceEntryName(draft.name, "skill");
      await onCreate(draft);
      onClose();
    } catch (cause) {
      setError(settingsErrorMessage(cause));
      setBusy(false);
      window.requestAnimationFrame(() => name.current?.select());
    }
  }

  return createPortal(<ImportDialog title="新建技能" className="new-skill-dialog" initialFocus="input" onClose={() => { if (!busy) onClose(); }}>
    <form onSubmit={create} onKeyDown={event => {
      if (event.nativeEvent.isComposing) { event.stopPropagation(); return; }
      if (event.key !== "Enter") return;
      if (event.metaKey || event.ctrlKey) { void create(event); return; }
      if (event.target === name.current) { event.preventDefault(); description.current?.focus(); }
      if (event.target === description.current) { event.preventDefault(); instructions.current?.focus(); }
    }}>
      <label>技能名称
        <input ref={name} required autoComplete="off" disabled={busy} value={draft.name} placeholder="例如，出课后练习"
          onChange={event => change({ name: event.target.value })} />
      </label>
      <label>什么时候用
        <input ref={description} required disabled={busy} value={draft.description} placeholder="例如，根据本节课的讲义出巩固练习时"
          onChange={event => change({ description: event.target.value })} />
      </label>
      <label>具体要求（选填）
        <textarea ref={instructions} rows={5} disabled={busy} value={draft.instructions} placeholder="写下步骤、格式或需要检查的地方，也可以创建后再补充。"
          onChange={event => change({ instructions: event.target.value })} />
      </label>
      {error && <p role="alert">{error}</p>}
      <footer>
        {(empty || draft === example) && <button type="button" className="skill-example" disabled={busy}
          onClick={() => { setDraft(empty ? example : blank); setError(""); name.current?.focus(); }}>{empty ? "填入示例" : "清空示例"}</button>}
        <button type="button" disabled={busy} onClick={onClose}>取消</button>
        <button type="submit" className="primary" disabled={busy || !ready}>{busy ? "正在创建…" : "创建"}</button>
      </footer>
    </form>
  </ImportDialog>, document.body);
}
