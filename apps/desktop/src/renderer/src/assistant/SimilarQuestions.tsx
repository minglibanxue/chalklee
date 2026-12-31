import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Check, ChevronDown, CircleAlert, CopyPlus, FolderPlus, LoaderCircle, Minus, Plus, RefreshCw, ShoppingBasket, SlidersHorizontal, Tag, X } from "lucide-react";
import { SIMILAR_PROMPT_ASK, SIMILAR_PROMPT_TITLE, type AssistantSimilarQuestion, type AssistantSimilarQuestionSource } from "../../../shared/agent/assistant";
import {
  AI_SIMILAR_BASKET_PATH, QUESTION_COLLECTION_FOLDER, draftQuestionSnapshot, isQuestionContextTag,
  type QuestionBasketItem
} from "../../../shared/questionBank/search";
import { DifficultyStars, QuestionSnapshotView, QuestionTypeTag } from "../questionBank/QuestionBankContent";
import { AppSelect } from "../ui/AppSelect";
import { tagName } from "../ui/tagName";
import type { AppSelectOption } from "../ui/appSelectBehavior";
import type { AssistantTurn } from "./assistantTurns";
import { EXTERNAL, ExternalHandOffButton, type useExternalHandOff } from "../conversion/ExternalHandOff";

export type SimilarDirectionKey = "numbers" | "parallel" | "harder" | "easier" | "pitfall" | "reformat" | "life" | "custom";

export interface SimilarDirectionSpec {
  kind: SimilarDirectionKey;
  custom: string;
}

export interface SimilarQuestionConfig {
  count: number;
  directions: SimilarDirectionSpec[];
  note: string;
}

export interface SimilarQuestionTarget {
  filePath: string;
  documentTitle: string;
  questionId: string;
  label: string | null;
}

/** A question saved in the workspace, as the card links to it. */
export interface CollectedQuestionRef {
  path: string;
  relativePath: string;
  documentTitle: string;
  questionId: string;
}

export const SIMILAR_MIN_COUNT = 1;
export const SIMILAR_MAX_COUNT = 5;
/** Slots past this are the model miscounting, not a teacher's request. */
const SIMILAR_MAX_SLOT = 20;

export const SIMILAR_DIRECTION_OPTIONS: ReadonlyArray<AppSelectOption & { value: SimilarDirectionKey }> = [
  { value: "numbers", label: "只改数值" },
  { value: "parallel", label: "举一反三" },
  { value: "harder", label: "提高难度" },
  { value: "easier", label: "降低难度" },
  { value: "pitfall", label: "易错专练", group: "" },
  { value: "reformat", label: "改变题型", group: "" },
  { value: "life", label: "生活情境", group: "" },
  { value: "custom", label: "自定要求", group: " " }
];

const SIMILAR_DIRECTION_LABELS = Object.fromEntries(SIMILAR_DIRECTION_OPTIONS.map(item => [item.value, item.label])) as Record<SimilarDirectionKey, string>;
// Numeric variants are opt-in because many questions have no variable quantities.
const DEFAULT_ROTATION: readonly SimilarDirectionKey[] = ["parallel", "pitfall", "harder", "reformat", "life", "easier"];
const REMEMBERED_CONFIG_KEY = "chalklee.similarQuestions.config";

const clampCount = (count: number) => Math.max(SIMILAR_MIN_COUNT, Math.min(SIMILAR_MAX_COUNT, Math.round(count)));

export function createDefaultSimilarConfig(count = 3): SimilarQuestionConfig {
  const clamped = clampCount(count);
  return {
    count: clamped,
    directions: Array.from({ length: clamped }, (_, index) => ({ kind: DEFAULT_ROTATION[index % DEFAULT_ROTATION.length], custom: "" })),
    note: ""
  };
}

/** Resizes the config while picking unused preset directions for newly added slots to avoid duplicates. */
export function resizeSimilarConfig(config: SimilarQuestionConfig, nextCount: number): SimilarQuestionConfig {
  const clamped = clampCount(nextCount);
  if (clamped === config.count) return config;
  if (clamped < config.count) return { ...config, count: clamped, directions: config.directions.slice(0, clamped) };
  const directions = [...config.directions];
  while (directions.length < clamped) {
    const used = new Set(directions.map(item => item.kind));
    const next = DEFAULT_ROTATION.find(kind => !used.has(kind)) ?? DEFAULT_ROTATION[directions.length % DEFAULT_ROTATION.length];
    directions.push({ kind: next, custom: "" });
  }
  return { ...config, count: clamped, directions };
}

/** The count and directions the teacher used last time; the supplementary note belongs to one question and is not kept. */
export function rememberedSimilarConfig(storage: Pick<Storage, "getItem"> | null = typeof localStorage === "undefined" ? null : localStorage): SimilarQuestionConfig {
  try {
    const saved = JSON.parse(storage?.getItem(REMEMBERED_CONFIG_KEY) ?? "null") as { count?: unknown; directions?: unknown } | null;
    if (!saved || typeof saved.count !== "number" || !Array.isArray(saved.directions)) return createDefaultSimilarConfig();
    const kinds = new Set<string>(SIMILAR_DIRECTION_OPTIONS.map(item => item.value));
    const directions = saved.directions.flatMap(item => {
      const { kind, custom } = (item ?? {}) as { kind?: unknown; custom?: unknown };
      return typeof kind === "string" && kinds.has(kind) ? [{ kind: kind as SimilarDirectionKey, custom: typeof custom === "string" ? custom.slice(0, 120) : "" }] : [];
    });
    const count = clampCount(saved.count);
    if (directions.length < count) return createDefaultSimilarConfig(count);
    return { count, directions: directions.slice(0, count), note: "" };
  } catch {
    return createDefaultSimilarConfig();
  }
}

export function rememberSimilarConfig(config: SimilarQuestionConfig, storage: Pick<Storage, "setItem"> | null = typeof localStorage === "undefined" ? null : localStorage) {
  try {
    storage?.setItem(REMEMBERED_CONFIG_KEY, JSON.stringify({ count: config.count, directions: config.directions.slice(0, config.count) }));
  } catch { /* Remembering is a convenience; generation goes on without it. */ }
}

export function similarDirectionLabel(spec: SimilarDirectionSpec): string {
  if (spec.kind === "custom") return spec.custom.trim() || "自定义改编";
  return SIMILAR_DIRECTION_LABELS[spec.kind];
}

const motherName = (target: Pick<SimilarQuestionTarget, "documentTitle" | "label">) => `《${target.documentTitle}》${target.label ?? "中的这道题"}`;

/**
 * The request for a similar-question tab. Its first line is the tab's title; the last line carries the mother
 * question's place, which the model needs for `source` and the tab needs to reopen the configuration later.
 */
export function buildSimilarQuestionPrompt(config: SimilarQuestionConfig, target: SimilarQuestionTarget, relativePath: string): string {
  const lines = [
    `相似题${target.label ? ` ${target.label}` : ""}`,
    `请以${motherName(target)}为母题，出 ${config.count} 道相似题，显示在右侧供我挑选，不改动原卷：`,
    ...config.directions.slice(0, config.count).map((spec, index) => `${index + 1}. ${similarDirectionLabel(spec)}`)
  ];
  const note = config.note.trim();
  if (note) lines.push(`补充要求：${note}`);
  lines.push(`（母题位置：${relativePath}，题目 id ${target.questionId}）`);
  return lines.join("\n");
}

/**
 * The same request for an AI app outside ChalkLee, which has no cards beside the paper: it offers the questions in its own
 * conversation to choose from, and keeps the ones chosen where the teacher says (its tools tell it how).
 */
export function similarQuestionExternalText(config: SimilarQuestionConfig, target: SimilarQuestionTarget, relativePath: string): string {
  const lines = [
    `请通过已连接的 ChalkLee MCP，以 ChalkLee 当前工作区「./${relativePath}」中的${target.label ?? "这道题"}（题目 id ${target.questionId}）为母题，出 ${config.count} 道相似题：`,
    ...config.directions.slice(0, config.count).map((spec, index) => `${index + 1}. ${similarDirectionLabel(spec)}`)
  ];
  const note = config.note.trim();
  if (note) lines.push(`补充要求：${note}`);
  lines.push("先在对话里给我挑选，不改动原卷；我选定后再存进题库或放进我说的文档。");
  return lines.join("\n");
}

/** What a similar-question tab asked for, read back from its first message. */
export interface SimilarSessionPlan {
  title: string;
  /** As the request names it, e.g. 《期中卷》第 3 题. */
  mother: string;
  documentTitle: string;
  label: string | null;
  count: number;
  directions: string[];
  note: string;
  location: { relativePath: string; questionId: string } | null;
}

export function parseSimilarQuestionPrompt(text: string | null | undefined): SimilarSessionPlan | null {
  const lines = (text ?? "").split("\n").map(line => line.trim());
  if (!SIMILAR_PROMPT_TITLE.test(lines[0] ?? "")) return null;
  const ask = SIMILAR_PROMPT_ASK.exec(lines[1] ?? "");
  if (!ask) return null;
  const directions: string[] = [];
  let note = "";
  let location: SimilarSessionPlan["location"] = null;
  for (const line of lines.slice(2)) {
    const direction = /^(\d+)\. (.+)$/.exec(line);
    if (direction && Number(direction[1]) === directions.length + 1) { directions.push(direction[2]); continue; }
    const extra = /^补充要求：(.+)$/.exec(line);
    if (extra) { note = extra[1]; continue; }
    const place = /^（母题位置：(.+)，题目 id (\S+)）$/.exec(line);
    if (place) location = { relativePath: place[1], questionId: place[2] };
  }
  const named = /^《(.+?)》(.*)$/.exec(ask[1]);
  const label = named && named[2] && named[2] !== "中的这道题" ? named[2] : null;
  return { title: lines[0], mother: ask[1], documentTitle: named?.[1] ?? ask[1], label, count: Number(ask[2]), directions, note, location };
}

/** A configuration that asks for the same thing again, for adjusting it in a new tab. */
export function similarConfigFromPlan(plan: SimilarSessionPlan): SimilarQuestionConfig {
  const presets = new Map(SIMILAR_DIRECTION_OPTIONS.filter(item => item.value !== "custom").map(item => [item.label, item.value]));
  const count = clampCount(plan.count);
  const directions = plan.directions.slice(0, count).map(label => {
    const kind = presets.get(label);
    return kind ? { kind, custom: "" } : { kind: "custom" as const, custom: label === "自定义改编" ? "" : label };
  });
  const known = directions.length ? { count: directions.length, directions, note: plan.note } : { ...createDefaultSimilarConfig(1), note: plan.note };
  return resizeSimilarConfig(known, count);
}

/** Shown in the basket's source line: where the variant came from, without the approach, which the tooltip gives. */
export function similarBasketSourceLabel(source?: Pick<AssistantSimilarQuestionSource, "documentTitle" | "label">): string {
  return source?.documentTitle ? `AI 改编自《${source.documentTitle}》${source.label ?? ""}` : "AI 相似题";
}

export interface SimilarSlot {
  slot: number;
  direction: string;
  question: AssistantSimilarQuestion | null;
  source?: AssistantSimilarQuestionSource;
}

/**
 * The first reply fills the plan in order. Later replies append after all planned and added cards,
 * leaving skipped or unfinished positions available for an explicit replacement.
 */
export function similarSlots(turns: readonly AssistantTurn[], plan: Pick<SimilarSessionPlan, "count" | "directions"> | null): SimilarSlot[] {
  const filled = new Map<number, SimilarSlot>();
  let last = plan?.count ?? 0;
  for (const [turnIndex, turn] of turns.entries()) {
    for (const block of turn.blocks) {
      if (block.kind !== "similarQuestions") continue;
      for (const step of block.steps) {
        const batch = step.details?.similarQuestions;
        for (const question of batch?.questions ?? []) {
          let slot = Number.isInteger(question.slot) && question.slot! >= 1 && question.slot! <= SIMILAR_MAX_SLOT ? question.slot! : 0;
          if (!slot) {
            slot = turnIndex === 0 ? 1 : last + 1;
            while (filled.has(slot)) slot++;
          }
          last = Math.max(last, slot);
          const source = batch?.source ?? filled.get(slot)?.source;
          filled.set(slot, { slot, direction: question.direction, question, ...(source ? { source } : {}) });
        }
      }
    }
  }
  return Array.from({ length: last }, (_, index) => filled.get(index + 1)
    ?? { slot: index + 1, direction: plan?.directions[index] ?? "相似题", question: null });
}

const NO_HIGHLIGHT = { words: [], tokens: [] };

/** Lightweight generation configuration shown in the ChalkLee AI tab before generating similar questions. */
export function SimilarQuestionConfigCard({
  target,
  config,
  disabled,
  handOff,
  onChange,
  onSubmit,
  onCancel
}: {
  target: SimilarQuestionTarget;
  config: SimilarQuestionConfig;
  disabled: boolean;
  /** Without a model the request goes to an AI app outside ChalkLee instead: copied, to paste there. */
  handOff?: ReturnType<typeof useExternalHandOff>;
  onChange(next: SimilarQuestionConfig): void;
  onSubmit(): void;
  onCancel(): void;
}) {
  const submit = () => { if (handOff) void handOff.handOff(); else onSubmit(); };
  const targetLabel = `${target.documentTitle}${target.label ? ` ${target.label}` : ""}`;
  return (
    <section className="assistant-similar-config" aria-label="相似题生成配置">
      <header className="assistant-similar-config-head">
        <span className="assistant-similar-config-title">
          <CopyPlus size={14} aria-hidden="true" />
          <strong>出相似题</strong>
        </span>
        <span className="assistant-similar-config-source" title={targetLabel}>{targetLabel}</span>
        <button type="button" className="question-bank-icon-button" title="取消" aria-label="关闭生成配置" onClick={onCancel}>
          <X size={13} />
        </button>
      </header>

      <div className="assistant-similar-row">
        <span className="assistant-similar-label">相似题数量</span>
        <div className="assistant-similar-stepper" role="group" aria-label="相似题数量">
          <span className="assistant-similar-stepper-value" aria-live="polite">{config.count}</span>
          <button
            type="button"
            aria-label="减少一道"
            disabled={config.count <= SIMILAR_MIN_COUNT}
            onClick={() => onChange(resizeSimilarConfig(config, config.count - 1))}
          >
            <Minus size={12} />
          </button>
          <button
            type="button"
            aria-label="增加一道"
            disabled={config.count >= SIMILAR_MAX_COUNT}
            onClick={() => onChange(resizeSimilarConfig(config, config.count + 1))}
          >
            <Plus size={12} />
          </button>
        </div>
      </div>

      <div className="assistant-similar-directions">
        <div className="assistant-similar-label">出题思路</div>
        <ol className="assistant-similar-direction-list">
          {config.directions.slice(0, config.count).map((spec, index) => (
            <li key={index} className="assistant-similar-direction-item">
              <div className="assistant-similar-direction-row">
                <span className="assistant-similar-index">{index + 1}</span>
                <AppSelect
                  className="assistant-similar-select"
                  label={`第 ${index + 1} 道出题思路`}
                  value={spec.kind}
                  options={SIMILAR_DIRECTION_OPTIONS}
                  onChange={value => {
                    const next = config.directions.map((item, position) =>
                      position === index ? { ...item, kind: value as SimilarDirectionKey } : item
                    );
                    onChange({ ...config, directions: next });
                  }}
                />
              </div>
              {spec.kind === "custom" ? (
                <input
                  type="text"
                  className="assistant-similar-input assistant-similar-custom-input"
                  value={spec.custom}
                  maxLength={120}
                  placeholder="输入改编思路，如：改为多选题、结合传统文化"
                  aria-label={`第 ${index + 1} 道自定要求`}
                  onChange={event => {
                    const value = event.target.value;
                    const next = config.directions.map((item, position) =>
                      position === index ? { ...item, custom: value } : item
                    );
                    onChange({ ...config, directions: next });
                  }}
                />
              ) : null}
            </li>
          ))}
        </ol>
      </div>

      <div className="assistant-similar-note">
        <label className="assistant-similar-label" htmlFor="assistant-similar-note-input">补充要求</label>
        <input
          id="assistant-similar-note-input"
          type="text"
          className="assistant-similar-input"
          value={config.note}
          maxLength={300}
          placeholder="可选，例如：结合物理浮力、不超纲"
          onChange={event => onChange({ ...config, note: event.target.value })}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && !disabled) {
              event.preventDefault();
              submit();
            }
          }}
        />
      </div>

      <footer className="assistant-similar-config-foot">
        {handOff ? <ExternalHandOffButton handOff={handOff} className="assistant-similar-submit" disabled={disabled}
          title={`复制出题要求，到 WorkBuddy、Codex 等${EXTERNAL}中粘贴发送，由它用自己的模型出题`} />
          : <button type="button" className="assistant-similar-submit" disabled={disabled} onClick={onSubmit}>
            <CopyPlus size={14} aria-hidden="true" />
            <span>生成 {config.count} 道相似题</span>
          </button>}
      </footer>
    </section>
  );
}

export interface SimilarQuestionsCardCallbacks {
  basket: readonly QuestionBasketItem[];
  onToggleBasket(question: AssistantSimilarQuestion, source?: AssistantSimilarQuestionSource): void;
  onAddAllBasket(items: ReadonlyArray<{ question: AssistantSimilarQuestion; source?: AssistantSimilarQuestionSource }>): void;
  /** Saves the question into this month's 归档题目 document, keeping its ID. */
  onCollect(question: AssistantSimilarQuestion): Promise<CollectedQuestionRef | null>;
  /** Where questions with these IDs are saved in the workspace, if anywhere. */
  locate(questionIds: string[]): Promise<CollectedQuestionRef[]>;
  onOpenDocument(path: string, questionId?: string): void;
}

/** The similar-question tab's candidates: the top line names the request, then one card per slot. */
export function SimilarQuestionsBoard({
  plan,
  slots,
  running,
  canAsk,
  callbacks,
  onReplace,
  onAdjust
}: {
  plan: SimilarSessionPlan;
  slots: readonly SimilarSlot[];
  running: boolean;
  /** Whether a new request can go out now: not while a reply is under way or without a model. */
  canAsk: boolean;
  callbacks?: SimilarQuestionsCardCallbacks;
  onReplace(slot: number, direction: string): void;
  onAdjust: (() => void) | null;
}) {
  const ready = slots.flatMap(slot => slot.question ? [{ question: slot.question, ...(slot.source ? { source: slot.source } : {}) }] : []);
  const basketIds = new Set((callbacks?.basket ?? []).filter(item => item.relativePath === AI_SIMILAR_BASKET_PATH).map(item => item.questionId));
  const allInBasket = ready.length > 0 && ready.every(item => basketIds.has(item.question.id));
  const idsKey = ready.map(item => item.question.id).join("\u0000");
  const [collected, setCollected] = useState<ReadonlyMap<string, CollectedQuestionRef>>(new Map());
  useEffect(() => {
    if (!callbacks || !idsKey) return;
    let cancelled = false;
    void callbacks.locate(idsKey.split("\u0000")).then(found => {
      if (!cancelled) setCollected(new Map(found.map(item => [item.questionId, item])));
    }).catch(() => undefined);
    return () => { cancelled = true; };
    // `callbacks` is rebuilt on every window render; the IDs decide when to look again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey]);

  return (
    <section className="assistant-similar-batch" aria-label="候选相似题">
      <header className="assistant-similar-batch-head">
        <span className="assistant-similar-batch-title">
          <CopyPlus size={14} aria-hidden="true" />
          <strong title={plan.mother}>{plan.mother}</strong>
        </span>
        {onAdjust ? (
          <button type="button" className="assistant-similar-quiet" disabled={!canAsk} onClick={onAdjust}>
            <SlidersHorizontal size={12} aria-hidden="true" />
            <span>调整</span>
          </button>
        ) : null}
      </header>
      <div className="assistant-similar-batch-plan">
        <span>{plan.count} 道：{plan.directions.join("、")}</span>
        {ready.length > 1 && callbacks ? (
          <button
            type="button"
            className={`assistant-similar-batch-all${allInBasket ? " done" : ""}`}
            disabled={allInBasket}
            onClick={() => callbacks.onAddAllBasket(ready)}
          >
            {allInBasket ? <Check size={12} aria-hidden="true" /> : <ShoppingBasket size={12} aria-hidden="true" />}
            <span>{allInBasket ? "已全部在选题篮" : "全部加入选题篮"}</span>
          </button>
        ) : null}
      </div>
      <div className="assistant-similar-list">
        {slots.map(slot => slot.question ? (
          <SimilarCandidateItem
            key={`${slot.slot}:${slot.question.id}`}
            slot={slot.slot}
            question={slot.question}
            source={slot.source}
            inBasket={basketIds.has(slot.question.id)}
            collected={collected.get(slot.question.id) ?? null}
            canAsk={canAsk}
            callbacks={callbacks}
            onCollected={saved => setCollected(current => new Map(current).set(saved.questionId, saved))}
            onReplace={() => onReplace(slot.slot, slot.question!.direction)}
          />
        ) : (
          <article key={slot.slot} className="assistant-similar-item placeholder" aria-busy={running}>
            <header className="assistant-similar-item-head">
              <span className="assistant-similar-item-num">{slot.slot}</span>
              <span className="assistant-similar-direction-pill">{slot.direction}</span>
              {running ? (
                <span className="assistant-similar-pending"><LoaderCircle size={12} className="assistant-spin" aria-hidden="true" />正在出题…</span>
              ) : (
                <>
                  <span className="assistant-similar-pending"><CircleAlert size={12} aria-hidden="true" />没有出好</span>
                  <button type="button" className="assistant-similar-quiet push" disabled={!canAsk} onClick={() => onReplace(slot.slot, slot.direction)}>
                    <RefreshCw size={12} aria-hidden="true" />
                    <span>换一道</span>
                  </button>
                </>
              )}
            </header>
          </article>
        ))}
      </div>
    </section>
  );
}

function SimilarCandidateItem({
  slot,
  question,
  source,
  inBasket,
  collected,
  canAsk,
  callbacks,
  onCollected,
  onReplace
}: {
  slot: number;
  question: AssistantSimilarQuestion;
  source?: AssistantSimilarQuestionSource;
  inBasket: boolean;
  collected: CollectedQuestionRef | null;
  canAsk: boolean;
  callbacks?: SimilarQuestionsCardCallbacks;
  onCollected(saved: CollectedQuestionRef): void;
  onReplace(): void;
}) {
  const [solutionsOpen, setSolutionsOpen] = useState(false);
  const [collecting, setCollecting] = useState(false);

  const snapshot = useMemo(
    () => draftQuestionSnapshot({ node: question.node, sourceLabel: question.direction }, question.id, AI_SIMILAR_BASKET_PATH),
    [question]
  );
  const topics = useMemo(() => question.tags.filter(tag => !isQuestionContextTag(tag)), [question.tags]);

  const collect = async () => {
    if (!callbacks || collecting || collected) return;
    setCollecting(true);
    try {
      const saved = await callbacks.onCollect(question);
      if (saved) onCollected(saved);
    } finally {
      setCollecting(false);
    }
  };

  return (
    <article className="assistant-similar-item">
      <header className="assistant-similar-item-head">
        <span className="assistant-similar-item-num">{slot}</span>
        <span className="assistant-similar-direction-pill" title={question.direction}>{question.direction}</span>
        <QuestionTypeTag type={question.type} />
        {question.difficulty ? <DifficultyStars difficulty={question.difficulty} /> : null}
        {question.hasSolutions ? (
          <button
            type="button"
            className="assistant-similar-solutions-toggle"
            aria-expanded={solutionsOpen}
            onClick={() => setSolutionsOpen(open => !open)}
          >
            <span>答案与解析</span>
            <ChevronDown size={12} className={solutionsOpen ? "open" : ""} aria-hidden="true" />
          </button>
        ) : null}
      </header>

      {question.note ? <p className="assistant-similar-item-note"><CircleAlert size={12} aria-hidden="true" />{question.note}</p> : null}

      <div className="assistant-similar-item-body">
        <QuestionSnapshotView
          snapshot={snapshot}
          highlight={NO_HIGHLIGHT}
          showSolutions={{ answer: solutionsOpen, analysis: solutionsOpen }}
        />
      </div>

      {topics.length ? (
        <div className="assistant-similar-item-tags">
          {topics.map(tag => (
            <span key={tag} className="assistant-similar-tag"><Tag size={10} aria-hidden="true" /><span data-overflow-tooltip={tag}>{tagName(tag)}</span></span>
          ))}
        </div>
      ) : null}

      {callbacks ? (
        <footer className="assistant-similar-item-actions">
          <button
            type="button"
            className={`assistant-similar-action${inBasket ? " selected" : " primary"}`}
            aria-pressed={inBasket}
            onClick={() => callbacks.onToggleBasket(question, source)}
          >
            {inBasket ? <Check size={12} aria-hidden="true" /> : <ShoppingBasket size={12} aria-hidden="true" />}
            <span>{inBasket ? "已在选题篮" : "加入选题篮"}</span>
          </button>
          {collected ? (
            <button
              type="button"
              className="assistant-similar-quiet saved"
              title={`已归档至“${collected.relativePath.replace(/\.chalklee$/i, "")}”，点击打开定位`}
              onClick={() => callbacks.onOpenDocument(collected.path, collected.questionId)}
            >
              <Check size={12} aria-hidden="true" />
              <span>已归档</span>
              <ArrowUpRight size={11} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              className="assistant-similar-quiet"
              disabled={collecting}
              title={`存进“${QUESTION_COLLECTION_FOLDER}”文件夹的当月文档，题库中可以搜到`}
              onClick={() => void collect()}
            >
              {collecting ? <LoaderCircle size={12} className="assistant-spin" aria-hidden="true" /> : <FolderPlus size={12} aria-hidden="true" />}
              <span>{collecting ? "正在存入…" : "存入题库"}</span>
            </button>
          )}
          <button type="button" className="assistant-similar-quiet push" disabled={!canAsk} title={`按“${question.direction}”重新出这一道`} onClick={onReplace}>
            <RefreshCw size={12} aria-hidden="true" />
            <span>换一道</span>
          </button>
        </footer>
      ) : null}
    </article>
  );
}
