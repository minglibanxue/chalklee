import type { Editor } from "@tiptap/core";
import type { createContentComponent } from "@tiptap/react";
import type { ReactPortal } from "react";
import { createPortal } from "react-dom";

type ContentComponent = ReturnType<typeof createContentComponent>;

/**
 * The registry through which React renders the editor's node views, like Tiptap's own (createContentComponent) except
 * that it doesn't copy every portal each time one is added. Tiptap's way is quadratic: a book has two thousand node views
 * and copying took about a third of a second when opening it. React reads the portals at most once per batch of changes.
 */
export function createNodeViewPortals(): ContentComponent {
  const subscribers = new Set<() => void>();
  const portals = new Map<string, ReactPortal>();
  let snapshot: Record<string, ReactPortal> = {};
  let stale = false;
  let queued = false;
  const changed = () => {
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
      snapshot = Object.fromEntries(portals);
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
      portals.set(id, createPortal(renderer.reactElement, renderer.element, id));
      changed();
    },
    removeRenderer(id) {
      if (portals.delete(id)) changed();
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
