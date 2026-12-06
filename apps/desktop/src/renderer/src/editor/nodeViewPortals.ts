import type { Editor } from "@tiptap/core";
import type { createContentComponent } from "@tiptap/react";
import { createElement, memo, type ReactElement, type ReactPortal } from "react";
import { createPortal } from "react-dom";

type ContentComponent = ReturnType<typeof createContentComponent>;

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
  let queued = false;
  const changed = (group: Group) => {
    group.element = null;
    stale = true;
    if (queued || !subscribers.size) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      subscribers.forEach(subscriber => subscriber());
    });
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
  return {
    subscribe(callback) {
      subscribers.add(callback);
      return () => { subscribers.delete(callback); };
    },
    getSnapshot,
    getServerSnapshot: getSnapshot,
    setRenderer(id, renderer) {
      let group = groupOf.get(id);
      if (!group) {
        group = groups.at(-1);
        if (!group || group.portals.size >= GROUP_SIZE) groups.push(group = { key: String(nextKey++), portals: new Map(), element: null });
        groupOf.set(id, group);
      }
      group.portals.set(id, createPortal(renderer.reactElement, renderer.element, id));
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
}

/** Makes `editor` use createNodeViewPortals. Call it before EditorContent receives the editor (onBeforeCreate): it sets
 * a registry of its own when it takes the editor and clears it when it lets go. */
export function installNodeViewPortals(editor: Editor): void {
  let current: ContentComponent | null = null;
  Object.defineProperty(editor, "contentComponent", {
    configurable: true,
    enumerable: true,
    get: () => current,
    set: (value: ContentComponent | null) => { current = value ? createNodeViewPortals() : null; }
  });
}
