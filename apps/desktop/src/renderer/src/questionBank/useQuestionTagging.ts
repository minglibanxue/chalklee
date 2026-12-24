import { useEffect, useState } from "react";
import { HOST_OUTDATED } from "../../../shared/remoteAi";
import type { TaggingChange, TaggingPreferences } from "../../../shared/questionBank/taggingScope";

// The settings dialog and both library panels share the workspace's latest saved choices.
const listeners = new Set<(root: string, value: TaggingPreferences) => void>();

export function useQuestionTagging(root: string | null) {
  const [saved, setSaved] = useState<{ root: string; value: TaggingPreferences } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setSaved(null);
    setError("");
    if (!root || !window.chalkLee.readQuestionTagging) return;
    let generation = 0;
    const receive = (workspace: string, value: TaggingPreferences) => {
      if (workspace !== root) return;
      generation++;
      setSaved({ root, value });
      setError("");
    };
    const read = () => {
      const request = ++generation;
      void window.chalkLee.readQuestionTagging!().then(value => {
        if (request === generation) receive(root, value);
      }, reason => { if (request === generation) setError(reason instanceof Error && reason.message === HOST_OUTDATED ? HOST_OUTDATED : "未能读取自动打标签设置"); });
    };
    read();
    listeners.add(receive);
    const dispose = window.chalkLee.onQuestionTagTreeChange?.(read);
    return () => { generation++; listeners.delete(receive); dispose?.(); };
  }, [root]);

  async function save(change: TaggingChange) {
    if (!root || !window.chalkLee.updateQuestionTagging) throw new Error("未能保存自动打标签设置");
    const value = await window.chalkLee.updateQuestionTagging(change, root);
    for (const listener of listeners) listener(root, value);
  }
  return { preferences: saved?.root === root ? saved?.value : undefined, error, save };
}
