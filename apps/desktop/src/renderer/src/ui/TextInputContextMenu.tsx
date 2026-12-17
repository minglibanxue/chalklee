import { useCallback, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { ClipboardPaste, Copy, Scissors, TextSelect } from "lucide-react";
import { AppContextMenu, type AppContextMenuItem } from "./AppContextMenu";

type EditableTextControl = HTMLInputElement | HTMLTextAreaElement;

const TEXT_INPUT_TYPES = new Set(["", "text", "password", "search", "url", "email", "tel"]);

function editableTextControl(target: EventTarget | null): EditableTextControl | null {
  const node = target as { tagName?: string; disabled?: boolean; getAttribute?(name: string): string | null } | null;
  if (!node || typeof node.tagName !== "string") return null;
  if (node.tagName === "TEXTAREA") return node.disabled ? null : (node as unknown as HTMLTextAreaElement);
  if (node.tagName === "INPUT") {
    const type = (node.getAttribute?.("type") ?? "text").toLowerCase();
    return !node.disabled && TEXT_INPUT_TYPES.has(type) ? (node as unknown as HTMLInputElement) : null;
  }
  return null;
}

function isPasswordInput(control: EditableTextControl) {
  return control.tagName === "INPUT" && (control.getAttribute("type") ?? "").toLowerCase() === "password";
}

function normalizeForControl(control: EditableTextControl, text: string) {
  return control.tagName === "INPUT" ? text.replace(/\r?\n/g, "") : text;
}

function setSelection(control: EditableTextControl, start: number, end: number) {
  if (typeof control.setSelectionRange !== "function") return;
  try { control.setSelectionRange(start, end); } catch { /* some input types disallow selection range */ }
}

function selectAll(control: EditableTextControl) {
  control.focus({ preventScroll: true });
  if (typeof control.select === "function") control.select();
  else setSelection(control, 0, control.value.length);
}

function replaceInputRange(control: EditableTextControl, rawStart: number, rawEnd: number, rawText: string) {
  const before = control.value;
  const start = Math.max(0, Math.min(rawStart, before.length));
  const end = Math.max(start, Math.min(rawEnd, before.length));
  const text = normalizeForControl(control, rawText);
  const maxLength = typeof control.maxLength === "number" && control.maxLength >= 0 ? control.maxLength : -1;
  const remaining = maxLength >= 0 ? Math.max(0, maxLength - (before.length - (end - start))) : text.length;
  const inserted = maxLength >= 0 ? text.slice(0, remaining) : text;
  const next = before.slice(0, start) + inserted + before.slice(end);
  if (next === before) return;

  control.focus({ preventScroll: true });
  setSelection(control, start, end);
  // Prefer Chromium's native editing commands so undo (Cmd/Ctrl+Z) behaves like typing.
  if (typeof document.execCommand === "function") {
    const ok = text ? document.execCommand("insertText", false, text) : document.execCommand("delete");
    if (ok && control.value !== before) return;
  }

  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), "value")?.set;
  if (setter) setter.call(control, next);
  else control.value = next;
  const caret = start + inserted.length;
  setSelection(control, caret, caret);
  control.dispatchEvent(new window.Event("input", { bubbles: true }));
}

async function writeClipboardText(text: string): Promise<void> {
  if (window.chalkLee?.copyText) {
    try { await window.chalkLee.copyText(text); return; } catch { /* fall through */ }
  }
  try { await navigator.clipboard?.writeText?.(text); } catch { /* clipboard unavailable */ }
}

async function readClipboardText(): Promise<string | null> {
  if (window.chalkLee?.readText) {
    try { return await window.chalkLee.readText(); } catch { /* fall through */ }
  }
  try {
    if (navigator.clipboard?.readText) return await navigator.clipboard.readText();
  } catch { /* clipboard unavailable */ }
  return null;
}

interface TextInputMenuState {
  id: number;
  control: EditableTextControl;
  x: number;
  y: number;
  start: number;
  end: number;
  canCut: boolean;
  canCopy: boolean;
  canPaste: boolean;
  canSelectAll: boolean;
}

/** Provides ChalkLee's themed cut/copy/paste/select-all menu for text inputs and textareas inside a container. */
export function useTextInputContextMenu() {
  const [state, setState] = useState<TextInputMenuState | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const requestIdRef = useRef(0);

  const openFor = useCallback((control: EditableTextControl, point?: { x: number; y: number }) => {
    if (document.activeElement !== control) control.focus({ preventScroll: true });
    const start = typeof control.selectionStart === "number" ? control.selectionStart : control.value.length;
    const end = typeof control.selectionEnd === "number" ? control.selectionEnd : start;
    const hasSelection = end > start;
    const password = isPasswordInput(control);
    const readOnly = Boolean(control.readOnly);
    const rect = control.getBoundingClientRect();
    const x = point ? point.x : rect.left + 24;
    const y = point ? point.y : rect.bottom;
    const id = ++requestIdRef.current;

    const show = (canPaste: boolean) => {
      if (requestIdRef.current !== id || !control.isConnected) return;
      setState({
        id, control, x, y, start, end,
        canCut: !password && !readOnly && hasSelection,
        canCopy: !password && hasSelection,
        canPaste,
        canSelectAll: control.value.length > 0
      });
    };

    if (readOnly) { show(false); return; }
    void readClipboardText().then(text => {
      show(text === null ? true : normalizeForControl(control, text).length > 0);
    });
  }, []);

  const close = useCallback((restoreFocus = false) => {
    requestIdRef.current++;
    const current = stateRef.current;
    stateRef.current = null;
    setState(null);
    if (restoreFocus && current?.control.isConnected) {
      current.control.focus({ preventScroll: true });
      setSelection(current.control, current.start, current.end);
    }
  }, []);

  const onContextMenu = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    const control = editableTextControl(event.target);
    if (!control) return;
    event.preventDefault();
    event.stopPropagation();
    openFor(control, event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : undefined);
  }, [openFor]);

  const onKeyDown = useCallback((event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return false;
    const control = editableTextControl(event.target);
    if (!control) return false;
    event.preventDefault();
    event.stopPropagation();
    openFor(control);
    return true;
  }, [openFor]);

  let menu = null;
  if (state) {
    const { control, start, end } = state;
    const modifier = window.chalkLee?.platform === "darwin" ? "⌘" : "Ctrl+";
    const selected = () => control.value.slice(start, end);
    const items: AppContextMenuItem[] = [
      {
        value: "cut", label: "剪切", icon: <Scissors size={14} />, shortcut: `${modifier}X`, disabled: !state.canCut,
        onSelect: () => {
          const text = selected();
          if (text) void writeClipboardText(text);
          replaceInputRange(control, start, end, "");
        }
      },
      {
        value: "copy", label: "复制", icon: <Copy size={14} />, shortcut: `${modifier}C`, disabled: !state.canCopy,
        onSelect: () => {
          const text = selected();
          if (text) void writeClipboardText(text);
        }
      },
      {
        value: "paste", label: "粘贴", icon: <ClipboardPaste size={14} />, shortcut: `${modifier}V`, disabled: !state.canPaste,
        onSelect: () => {
          // The page cannot read this computer's clipboard there; the window pastes into the field as ⌘V would.
          if (window.chalkLeeRemoteWindow) {
            control.focus({ preventScroll: true });
            setSelection(control, start, end);
            void window.chalkLeeRemoteWindow.paste();
            return;
          }
          void readClipboardText().then(text => {
            if (!text || !control.isConnected || control.disabled || control.readOnly) return;
            replaceInputRange(control, start, end, text);
          });
        }
      },
      {
        value: "select-all", label: "全选", icon: <TextSelect size={14} />, shortcut: `${modifier}A`, separatorBefore: true, disabled: !state.canSelectAll,
        onSelect: () => selectAll(control)
      }
    ];
    menu = <AppContextMenu key={state.id} x={state.x} y={state.y} label="输入框编辑操作" items={items} onClose={close} />;
  }

  return { onContextMenu, onKeyDown, menu };
}
