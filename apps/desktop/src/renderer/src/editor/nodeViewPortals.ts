import type { Editor } from "@tiptap/core";
import type { createContentComponent, NodeViewProps } from "@tiptap/react";
import { createElement, Fragment, memo, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactElement, type ReactPortal } from "react";
import { createPortal, flushSync } from "react-dom";
import { installPaperTextSelection } from "./paperTextSelection";

type ContentComponent = ReturnType<typeof createContentComponent>;

const pendingPortals = new WeakMap<ContentComponent, () => void>();

/** Finish one scroll batch before measuring its new questions. The temporary
 * ProseMirror wrappers have neither the final ancestors nor their widths. */
export function mountPaperPortals(editor: PaperEditor) {
  const notify = editor.contentComponent && pendingPortals.get(editor.contentComponent);
  if (notify) flushSync(notify);
}

/** How many node views render together. */
const GROUP_SIZE = 64;

/** Node views rendering together: a change to one of them renders its group again, and React passes over the others. */
const PortalGroup = memo(function PortalGroup({ portals }: { portals: ReactPortal[] }) {
  return portals;
});

interface Group { key: string; portals: Map<string, ReactPortal>; element: ReactElement | null }

/**
 * The registry through which React renders the editor's node views, in place of Tiptap's own (createContentComponent).
 * Tiptap's copies every portal each time one is added, which in a book of two thousand node views took a third of a
 * second when opening it, and gives React the whole list to compare again whenever one of them changes, as on each
 * key typed in a question. This one keeps the portals in groups and gives Tiptap's Portals the groups to render.
 */
export function createNodeViewPortals(): ContentComponent {
  const subscribers = new Set<() => void>();
  const groups: Group[] = [];
  const groupOf = new Map<string, Group>();
  let nextKey = 0;
  let snapshot: Record<string, ReactPortal> = {};
  let stale = false;
  const changed = (group: Group, immediate = false) => {
    group.element = null;
    stale = true;
    if (immediate) {
      subscribers.forEach(subscriber => subscriber());
      return;
    }
    if (!subscribers.size || pendingPortals.has(registry)) return;
    const notify = () => {
      if (pendingPortals.get(registry) !== notify) return;
      pendingPortals.delete(registry);
      subscribers.forEach(subscriber => subscriber());
    };
    pendingPortals.set(registry, notify);
    queueMicrotask(notify);
  };
  const getSnapshot = () => {
    if (stale) {
      const elements: Record<string, ReactElement> = {};
      for (const group of groups) {
        elements[group.key] = group.element ??= createElement(PortalGroup, { key: group.key, portals: [...group.portals.values()] });
      }
      // Tiptap's Portals renders the values as its children.
      snapshot = elements as unknown as Record<string, ReactPortal>;
      stale = false;
    }
    return snapshot;
  };
  const registry: ContentComponent = {
    subscribe(callback) {
      subscribers.add(callback);
      return () => { subscribers.delete(callback); };
    },
    getSnapshot,
    getServerSnapshot: getSnapshot,
    setRenderer(id, renderer) {
      let group = groupOf.get(id);
      const mounting = !group;
      if (!group) {
        group = groups.at(-1);
        if (!group || group.portals.size >= GROUP_SIZE) groups.push(group = { key: String(nextKey++), portals: new Map(), element: null });
        groupOf.set(id, group);
      }
      group.portals.set(id, createPortal(renderer.reactElement, renderer.element, id));
      // Tiptap constructs new views inside flushSync. Attach the selected
      // question or table before ProseMirror sets the selection. Otherwise
      // dropping a picture into a cell can move the entire tbody with the
      // selection inside it, forcing another layout and selection restore.
      if (mounting && subscribers.size) {
        const { node, editor, getPos } = renderer.props as Partial<NodeViewProps>;
        if (editor && (node?.type.name === "question" || node?.type.name === "questionGroup" || node?.type.name === "table")) {
          const { from, to } = editor.state.selection;
          const start = getPos?.();
          if (typeof start === "number" && from > start && to < start + node.nodeSize) {
            changed(group, true);
            return;
          }
        }
      }
      changed(group);
    },
    removeRenderer(id) {
      const group = groupOf.get(id);
      if (!group) return;
      groupOf.delete(id);
      group.portals.delete(id);
      if (!group.portals.size) groups.splice(groups.indexOf(group), 1);
      changed(group);
    }
  };
  return registry;
}

type PaperEditor = Editor & { contentComponent?: ContentComponent; isEditorContentInitialized?: boolean };

/** Install before construction of the first ProseMirror view. The surface
 * attaches that view directly, so opening a book builds each node view once. */
export function installNodeViewPortals(editor: PaperEditor) {
  editor.contentComponent = createNodeViewPortals();
  editor.on("destroy", () => { delete editor.contentComponent; });
}

const PaperPortals = memo(function PaperPortals({ registry }: { registry: ContentComponent }) {
  const groups = useSyncExternalStore(registry.subscribe, registry.getSnapshot, registry.getServerSnapshot);
  return Object.values(groups);
});

export function ChalkLeeEditorSurface({ editor, style }: { editor: PaperEditor | null; style?: CSSProperties }) {
  const host = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState<PaperEditor | null>(null);
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed || !host.current) return;
    const dom = editor.view.dom;
    const removeSelection = editor.state.doc.childCount >= 128 ? installPaperTextSelection(dom) : undefined;
    host.current.appendChild(dom);
    editor.setOptions({ element: host.current });
    editor.isEditorContentInitialized = true;
    // Table and picture controls measure their containing paper on mount.
    setMounted(editor);
    return () => {
      editor.isEditorContentInitialized = false;
      removeSelection?.();
      // The editor owns its DOM. It can be reattached during a React remount
      // or destroyed normally by useEditor when the paper closes.
      dom.remove();
    };
  }, [editor]);
  return createElement(Fragment, null,
    createElement("div", { ref: host, className: "chalklee-editor-surface", style }),
    mounted === editor && editor?.contentComponent && createElement(PaperPortals, { registry: editor.contentComponent }));
}
