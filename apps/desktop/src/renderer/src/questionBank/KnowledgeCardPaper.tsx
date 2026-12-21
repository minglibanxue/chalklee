import { Extension, type JSONContent } from "@tiptap/core";
import { NodeSelection, Plugin, TextSelection } from "@tiptap/pm/state";
import { EditorContent, useEditor } from "@tiptap/react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { KnowledgeSnapshot } from "../../../shared/questionBank/knowledge";
import type { KnowledgeForEdit } from "../../../shared/questionBank/knowledgeEdit";
import type { QuestionCardPicture, QuestionContentNode, QuestionContentSaveResult } from "../../../shared/questionBank/contentEdit";
import { chalkLeeQuestionNumberPaperAttributes } from "../editor/autoNumbers";
import { blockInsertionLocationLabel, captureEditorBlockInsertionBookmark, insertContentsAt, resolveEditorBlockInsertionBookmark } from "../editor/blockInsertion";
import type { ChalkLeeCropRect } from "../editor/ChalkLeeImageCrop";
import { ChalkLeeMathEditingHost } from "../editor/ChalkLeeMathEditor";
import { sanitizeChalkLeeEditorJson } from "../editor/editing";
import { prepareEditorContent } from "../editor/editorContent";
import { chalkLeeExtensions } from "../editor/editorSchema";
import { caretInOption, croppedFigure, figurePosition, newFigure, replaceFigureAsset } from "../editor/figureEditing";
import { CHALKLEE_CROP_IMAGE_EVENT, CHALKLEE_REPLACE_IMAGE_EVENT } from "../editor/imagePairs";
import { chalkLeeImageFiles, readChalkLeeImageFile, type ChalkLeeImageData } from "../editor/imageFiles";
import { ChalkLeeImageDisplayContext, ChalkLeeImagePictureEditingContext, chalkLeeClipboardExtension, createChalkLeeImageDisplayUrls } from "../editor/imageDisplayUrls";
import { chalkLeeEditorLayout } from "../editor/layoutAppearance";
import { flushChalkLeePendingEditorDrafts } from "../editor/mathEditing";
import { chalkLeeSearchDecorations, chalkLeeSearchHighlightKey, chalkLeeSearchHighlightTransaction } from "../editor/searchHighlight";
import { holdQuestionCardEdit } from "./questionCardEdits";
import { QuestionCardToolbar } from "./QuestionCardToolbar";
import { QUESTION_CARD_FOLD_HEIGHT, questionCardFolds } from "./questionCardFold";
import { useQuestionCardLook } from "./questionCardLook";
import type { QuestionBankHighlight } from "./questionPresentation";

/** What saving a piece of knowledge edited on its card came to; its first block may be another one now. */
export type KnowledgeContentSaveResult = QuestionContentSaveResult & { knowledgeId: string };

const errorText = (reason: unknown) => reason instanceof Error ? reason.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(reason);
type CardAsset = { mediaType: string; data: Uint8Array };

/** A piece of knowledge holds explanation only, and only pictures the card has: its own and those put in on it. */
const knowledgeGuard = (assets: ReadonlyMap<string, CardAsset>) => Extension.create({
  name: "knowledgeCardGuard",
  addProseMirrorPlugins: () => [new Plugin({
    filterTransaction: transaction => {
      if (!transaction.docChanged) return true;
      let allowed = true;
      transaction.doc.descendants(node => {
        const name = node.type.name;
        if (name === "question" || name === "questionGroup") allowed = false;
        else if ((name === "image" || name === "imageInline") && !assets.has(String(node.attrs.assetId))) allowed = false;
        return allowed;
      });
      return allowed;
    }
  })]
});

const blocksIn = (content: JSONContent) => (sanitizeChalkLeeEditorJson(content).content ?? []) as QuestionContentNode[];

/** The word under a point, for a double-click to select it as on the paper; null when the point is not on one. */
function wordAt(view: { dom: Element; posAtDOM(node: Node, offset: number): number }, x: number, y: number) {
  const caret = document.caretRangeFromPoint(x, y);
  const node = caret?.startContainer;
  if (!caret || !(node instanceof Text) || !view.dom.contains(node)) return null;
  for (const part of new Intl.Segmenter("zh", { granularity: "word" }).segment(node.data)) {
    const end = part.index + part.segment.length;
    if (!part.isWordLike || caret.startOffset < part.index || caret.startOffset > end) continue;
    try { return { from: view.posAtDOM(node, part.index), to: view.posAtDOM(node, end) }; } catch { return null; }
  }
  return null;
}

export interface KnowledgeCardPaperProps {
  snapshot: KnowledgeSnapshot;
  highlight: QuestionBankHighlight;
  editing: boolean;
  /** The library is on screen; leaving it saves what was typed. */
  active: boolean;
  foldLong?: boolean;
  /** Where the teacher double-clicked, for the caret. */
  caret: { x: number; y: number } | null;
  /** The place in the card's head for the editing toolbar. */
  toolbarHost: HTMLElement | null;
  onClose(result: KnowledgeContentSaveResult | null): void;
}

/** A piece of knowledge on its card, drawn by the paper's own editor: reading and editing are the same page. */
export function KnowledgeCardPaper(props: KnowledgeCardPaperProps) {
  // What is being edited stays put while the index catches up with other changes.
  const shown = useRef(props.snapshot);
  if (!props.editing) shown.current = props.snapshot;
  const { location } = shown.current;
  return <CardPaper key={`${location.path}\u0000${location.knowledgeId}`} {...props} snapshot={shown.current} />;
}

function CardPaper({ snapshot, highlight, editing, active, foldLong = true, caret, toolbarHost, onClose }: KnowledgeCardPaperProps) {
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState<KnowledgeForEdit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLElement>(null);
  const look = useQuestionCardLook(snapshot.document, pageRef, paperRef, snapshot.paper.hasMath);
  const shownHeight = look.height * look.scale;
  const foldable = foldLong && questionCardFolds(shownHeight) && !loaded;
  const folded = foldable && !expanded;
  const loadedRef = useRef<KnowledgeForEdit | null>(null);
  const initialRef = useRef<string | null>(null);
  const latestRef = useRef<QuestionContentNode[] | null>(null);
  const savingRef = useRef<Promise<boolean> | null>(null);
  const closedRef = useRef(true);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const caretRef = useRef(caret);
  caretRef.current = caret;

  const [assets] = useState(() => new Map<string, CardAsset>());
  for (const asset of snapshot.assets) if (!assets.has(asset.id)) assets.set(asset.id, { mediaType: asset.mediaType, data: new Uint8Array(asset.data) });
  // Pictures cropped, replaced or put in on this card, which its documents do not have yet: saving brings them along.
  const [made] = useState(() => new Set<string>());
  const readAsset = useCallback((id: string) => assets.get(id), [assets]);
  const documentRef = useRef(snapshot.document);
  documentRef.current = snapshot.document;
  const [displayUrls] = useState(() => createChalkLeeImageDisplayUrls(readAsset));
  const addPicture = useCallback((image: CardAsset & { fileName?: string }) => {
    const id = `asset_${crypto.randomUUID()}`;
    assets.set(id, { mediaType: image.mediaType, data: image.data });
    made.add(id);
    return id;
  }, [assets, made]);
  const extensions = useMemo(() => [...chalkLeeExtensions, chalkLeeClipboardExtension(readAsset, {
    appearance: () => documentRef.current.appearance, pictures: () => assets, addPicture
  }), knowledgeGuard(assets)], [assets, readAsset, addPicture]);
  const content = useMemo(() => prepareEditorContent(snapshot.document), [snapshot]);
  const pasteFilesRef = useRef<(files: File[]) => void>(() => {});
  const takeFiles = (files: File[]) => { if (!files.length) return false; pasteFilesRef.current(files); return true; };
  const editor = useEditor({
    injectCSS: false,
    immediatelyRender: false,
    editable: false,
    extensions,
    content,
    onDestroy: () => displayUrls.clear(),
    onCreate: () => window.requestAnimationFrame(() => setReady(true)),
    onUpdate: ({ editor: current }) => {
      if (closedRef.current) return;
      latestRef.current = blocksIn(current.getJSON());
      setError(null);
    },
    editorProps: {
      attributes: { class: "chalklee-editor-content", spellcheck: "true", "aria-label": "知识内容" },
      // Read-only, the browser selects text itself so it can be copied; the editor takes over once editing.
      handleDOMEvents: { mousedown: view => !view.editable },
      handleDrop: (view, event) => { if (!view.editable || !takeFiles(chalkLeeImageFiles(event.dataTransfer))) return false; event.preventDefault(); return true; },
      handlePaste: (view, event) => { if (!view.editable || !takeFiles(chalkLeeImageFiles(event.clipboardData))) return false; event.preventDefault(); return true; }
    }
  });

  const replaceContent = useCallback((next: JSONContent) => {
    if (!editor || editor.isDestroyed || JSON.stringify(blocksIn(next)) === JSON.stringify(blocksIn(editor.getJSON()))) return;
    editor.chain().setMeta("addToHistory", false).setContent(next, { emitUpdate: false }).run();
  }, [editor]);
  // A saved change, here or in the document, redraws the same paper.
  const appliedContent = useRef(content);
  useEffect(() => {
    if (!ready || editing || appliedContent.current === content) return;
    appliedContent.current = content;
    replaceContent(content);
  }, [ready, editing, content, replaceContent]);

  // The words searched for are marked on the paper; editing clears the marks.
  useEffect(() => {
    if (!editor || !ready || editor.isDestroyed) return;
    const marks = !editing && (highlight.words.length || highlight.tokens.length) ? chalkLeeSearchDecorations(editor.state.doc, null, highlight) : null;
    editor.view.dispatch(marks ? editor.state.tr.setMeta(chalkLeeSearchHighlightKey, marks).setMeta("addToHistory", false) : chalkLeeSearchHighlightTransaction(editor.state, null));
  }, [editor, ready, editing, highlight, content]);

  useEffect(() => { if (!foldLong) setExpanded(false); }, [foldLong]);
  // Folding again brings a card whose top had scrolled away back to its start.
  const wasExpanded = useRef(false);
  useLayoutEffect(() => {
    const folding = wasExpanded.current && !expanded && folded;
    wasExpanded.current = expanded;
    if (!folding) return;
    const card = shellRef.current?.closest(".knowledge-card"), list = card?.closest(".question-library-list");
    if (card && list && card.getBoundingClientRect().top < list.getBoundingClientRect().top) card.scrollIntoView({ block: "start" });
  }, [expanded, folded]);

  // Opening for editing starts from what the document holds now, unsaved edits included.
  useEffect(() => {
    if (!editor || !ready || !editing) return;
    let cancelled = false;
    const read = window.chalkLee.readKnowledgeForEdit;
    (read ? read(snapshot.location.path, snapshot.location.knowledgeId) : Promise.reject(new Error("这个版本还不能编辑知识。"))).then(result => {
      if (cancelled || editor.isDestroyed) return;
      for (const asset of result.assets) if (!assets.has(asset.id)) assets.set(asset.id, { mediaType: asset.mediaType, data: new Uint8Array(asset.data) });
      replaceContent(prepareEditorContent(result.document));
      const blocks = blocksIn(editor.getJSON());
      initialRef.current = JSON.stringify(blocks);
      latestRef.current = blocks;
      loadedRef.current = result;
      closedRef.current = false;
      editor.setEditable(true, false);
      const { doc } = editor.state;
      const target = caretRef.current;
      const point = target ? editor.view.posAtCoords({ left: target.x, top: target.y })?.pos : undefined;
      const word = target ? wordAt(editor.view, target.x, target.y) : null;
      editor.view.dispatch(editor.state.tr.setSelection(word ? TextSelection.create(doc, word.from, word.to)
        : point === undefined ? TextSelection.atEnd(doc) : TextSelection.near(doc.resolve(point))));
      editor.view.focus();
      setLoaded(result);
    }).catch(reason => { if (!cancelled) setError(errorText(reason)); });
    return () => {
      cancelled = true;
      setLoaded(null);
      setError(null);
      setNotice(null);
      if (!editor.isDestroyed) editor.setEditable(false, false);
    };
  }, [editor, ready, editing, assets, replaceContent, snapshot.location.path, snapshot.location.knowledgeId]);

  // Pictures as on the paper: put in at the caret, replaced, cropped. They stay on the card until it is saved.
  const revisionRef = useRef(0);
  useEffect(() => {
    if (!editor) return;
    const count = () => { revisionRef.current++; };
    editor.on("update", count);
    return () => { editor.off("update", count); };
  }, [editor]);
  const [readingPicture, setReadingPicture] = useState(false);
  const insertPictures = useCallback((images: ChalkLeeImageData[], bookmark: ReturnType<typeof captureEditorBlockInsertionBookmark>) => {
    if (!editor || editor.isDestroyed || !editor.isEditable) return;
    for (const image of images) {
      const resolution = resolveEditorBlockInsertionBookmark(editor, bookmark, revisionRef.current);
      if (!resolution.ok) { setNotice("图片未插入：原光标位置已失效，请重新选择位置后再试"); return; }
      insertContentsAt(editor, resolution.destination.position, [newFigure(addPicture(image), image)], 0, "node");
      setNotice(`已在${blockInsertionLocationLabel(resolution.destination)}插入图片，并已选中`);
      bookmark = captureEditorBlockInsertionBookmark(editor, revisionRef.current);
    }
  }, [editor, addPicture]);
  pasteFilesRef.current = files => {
    if (!editor) return;
    const { selection } = editor.state;
    const replacing = selection instanceof NodeSelection && ["image", "imageInline"].includes(selection.node.type.name) ? String(selection.node.attrs.id) : null;
    const bookmark = captureEditorBlockInsertionBookmark(editor, revisionRef.current), small = caretInOption(editor);
    void Promise.all(files.map(file => readChalkLeeImageFile(file, small ? 100 : 300))).then(images => {
      if (editor.isDestroyed || !editor.isEditable) return;
      if (replacing) {
        if (replaceFigureAsset(editor, replacing, addPicture(images[0]), images[0].widthPt)) setNotice("已替换图片，大小和排版保持不变，可撤销");
      } else insertPictures(images, bookmark);
    }).catch(reason => setNotice(`图片插入失败：${errorText(reason)}`));
  };
  const chooseInsertedPicture = useCallback(() => {
    if (!editor || readingPicture) return;
    const bookmark = captureEditorBlockInsertionBookmark(editor, revisionRef.current);
    setReadingPicture(true);
    window.chalkLee.chooseChalkLeeImage().then(result => {
      if (!result.canceled) insertPictures([{ fileName: result.fileName, mediaType: result.mediaType, data: new Uint8Array(result.data) }], bookmark);
    }).catch(reason => setNotice(`图片插入失败：${errorText(reason)}`)).finally(() => setReadingPicture(false));
  }, [editor, insertPictures, readingPicture]);
  useEffect(() => {
    if (!editor || !loaded) return;
    const dom = editor.view.dom;
    const replace = (event: Event) => {
      const { nodeId } = (event as CustomEvent<{ nodeId: string }>).detail;
      void window.chalkLee.chooseChalkLeeImage().then(result => {
        if (result.canceled || editor.isDestroyed) return;
        if (replaceFigureAsset(editor, nodeId, addPicture({ fileName: result.fileName, mediaType: result.mediaType, data: new Uint8Array(result.data) }))) setNotice("已替换图片，大小和排版保持不变，可撤销");
      }).catch(reason => setNotice(`图片替换失败：${errorText(reason)}`));
    };
    const crop = (event: Event) => {
      const { nodeId, rect } = (event as CustomEvent<{ nodeId: string; rect: ChalkLeeCropRect }>).detail;
      const node = figurePosition(editor.state.doc, nodeId)?.node, picture = node ? assets.get(String(node.attrs.assetId ?? "")) : undefined;
      if (!node || !picture) { setNotice("图片裁剪失败：找不到原图"); return; }
      void croppedFigure(node, picture.data, picture.mediaType, rect).then(image => {
        if (!editor.isDestroyed && replaceFigureAsset(editor, nodeId, addPicture(image), image.widthPt)) setNotice("已裁剪图片，可撤销");
      }).catch(reason => setNotice(`图片裁剪失败：${errorText(reason)}`));
    };
    dom.addEventListener(CHALKLEE_REPLACE_IMAGE_EVENT, replace);
    dom.addEventListener(CHALKLEE_CROP_IMAGE_EVENT, crop);
    return () => {
      dom.removeEventListener(CHALKLEE_REPLACE_IMAGE_EVENT, replace);
      dom.removeEventListener(CHALKLEE_CROP_IMAGE_EVENT, crop);
    };
  }, [editor, loaded, assets, addPicture]);

  const unchanged = () => !latestRef.current || JSON.stringify(latestRef.current) === initialRef.current;
  /** The pictures made on the card that what is saved shows. */
  const madePictures = (blocks: QuestionContentNode[]): QuestionCardPicture[] => {
    const shownIds = new Set<string>();
    const collect = (part: QuestionContentNode) => { if (part.attrs?.assetId) shownIds.add(String(part.attrs.assetId)); part.content?.forEach(collect); };
    blocks.forEach(collect);
    return [...made].filter(id => shownIds.has(id)).map(id => {
      const { mediaType, data } = assets.get(id)!;
      return { id, mediaType, data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer };
    });
  };
  const save = (opened: KnowledgeForEdit, blocks: QuestionContentNode[]) => {
    const write = window.chalkLee.saveKnowledgeContent;
    return write ? write(opened.path, opened.knowledgeId, opened.key, blocks, madePictures(blocks)) : Promise.reject(new Error("这个版本还不能编辑知识。"));
  };
  const commit = useCallback((): Promise<boolean> => {
    if (savingRef.current) return savingRef.current;
    const opened = loadedRef.current;
    if (closedRef.current || !opened) return Promise.resolve(true);
    if (editor && !editor.isDestroyed) {
      flushChalkLeePendingEditorDrafts(editor);
      latestRef.current = blocksIn(editor.getJSON());
    }
    if (unchanged()) { closedRef.current = true; onCloseRef.current(null); return Promise.resolve(true); }
    setSaving(true);
    const saving = save(opened, latestRef.current!)
      .then(result => { closedRef.current = true; onCloseRef.current(result); return true; })
      .catch(reason => { setError(`未能保存：${errorText(reason)}`); return false; })
      .finally(() => { savingRef.current = null; setSaving(false); });
    savingRef.current = saving;
    return saving;
  }, [editor]);
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const discard = () => {
    closedRef.current = true;
    if (editor && !editor.isDestroyed) editor.chain().setMeta("addToHistory", false).setContent(content, { emitUpdate: false }).run();
    onClose(null);
  };

  useEffect(() => {
    if (!editing) return;
    return holdQuestionCardEdit(() => commitRef.current());
  }, [editing]);
  useEffect(() => { if (editing && !active) void commitRef.current(); }, [editing, active]);
  useEffect(() => {
    if (!loaded) return;
    const leave = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (shellRef.current?.contains(target) || target?.closest?.(".chalklee-formula-tools, .chalklee-inline-math-bar, [class*='ML__'], math-field, .question-card-done, .question-card-toolbar")) return;
      void commitRef.current();
    };
    document.addEventListener("pointerdown", leave, true);
    return () => document.removeEventListener("pointerdown", leave, true);
  }, [loaded]);
  // A card taken away while being edited, by a new search say, still saves what was typed.
  useEffect(() => () => {
    const opened = loadedRef.current;
    if (closedRef.current || !opened || savingRef.current || unchanged()) return;
    closedRef.current = true;
    void save(opened, latestRef.current!)
      .then(result => onCloseRef.current(result))
      .catch(reason => onCloseRef.current({ papers: 0, undoId: null, different: [], failed: [opened.path.split(/[\\/]/).pop()!.replace(/\.chalklee$/i, "")], error: errorText(reason), knowledgeId: opened.knowledgeId }));
  }, []);

  const numbering = useMemo(() => chalkLeeQuestionNumberPaperAttributes(chalkLeeEditorLayout(snapshot.document).questionNumbering), [snapshot]);
  const syncPapers = loaded?.syncPapers ?? 1;
  const hint = error ?? notice ?? (saving ? "正在保存…" : editing && syncPapers > 1 ? `修改会同步到 ${syncPapers} 份文档` : null);
  return (
    <div ref={shellRef} className="question-card-sheet"
      onClick={editing ? event => event.stopPropagation() : undefined}
      onKeyDown={editing ? event => {
        event.stopPropagation();
        if (event.key !== "Escape" || event.nativeEvent.isComposing || (event.target as Element).closest?.(".chalklee-formula-tools")) return;
        event.preventDefault();
        void commitRef.current();
      } : undefined}>
      {editor && loaded ? <ChalkLeeMathEditingHost editor={editor} active={active} onSave={() => void commitRef.current()} onNotice={setNotice} /> : null}
      {editor && loaded && toolbarHost ? createPortal(<QuestionCardToolbar editor={editor} label="知识编辑工具栏" imageBusy={readingPicture} onInsertImage={chooseInsertedPicture} onNotice={setNotice} />, toolbarHost) : null}
      <div ref={pageRef} className="question-card-page" data-ready={ready ? "true" : "false"}>
        <div className="question-card-window" data-fold={folded ? "bottom" : undefined} style={folded ? { height: QUESTION_CARD_FOLD_HEIGHT } : undefined}>
          <article ref={paperRef} {...numbering.attributes} data-chalklee-design={look.scope} data-zoom={look.scale}
            style={{ ...look.style, ...numbering.style } as CSSProperties}
            className={`chalklee-paper question-card-paper${editing ? "" : " hide-answer-space"}`}>
            {look.labelCss ? <style data-chalklee-design-layout="">{look.labelCss}</style> : null}
            <ChalkLeeImagePictureEditingContext.Provider value={Boolean(loaded)}>
              <ChalkLeeImageDisplayContext.Provider value={displayUrls}>
                <EditorContent className="chalklee-editor-surface" editor={editor} />
              </ChalkLeeImageDisplayContext.Provider>
            </ChalkLeeImagePictureEditingContext.Provider>
          </article>
        </div>
      </div>
      {ready && foldable ? (
        <button type="button" className="question-card-unfold" aria-expanded={!folded} onClick={() => setExpanded(!expanded)}>
          {folded ? <>展开全部<ChevronDown size={13} aria-hidden="true" /></> : <>收起<ChevronUp size={13} aria-hidden="true" /></>}
        </button>
      ) : null}
      {hint ? (
        <p className={`question-card-edit-note${error ? " is-error" : ""}`} role={error ? "alert" : undefined} aria-live="polite">
          <span>{hint}</span>
          {error ? <button type="button" onClick={discard}>放弃修改</button> : null}
        </p>
      ) : null}
    </div>
  );
}
