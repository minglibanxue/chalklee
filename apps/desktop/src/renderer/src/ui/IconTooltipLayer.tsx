import { TagNameContent } from "./tagName";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

type TooltipPlacement = "top" | "right" | "bottom" | "left";

interface TooltipState {
  label: string;
  left: number;
  top: number;
  placement: TooltipPlacement;
  variant: "default" | "filename" | "tag";
}

/** Let text wrap between formulas. Scale only a formula wider than the entire tooltip. */
function fitTagFormulas(tooltip: HTMLElement) {
  const label = tooltip.querySelector<HTMLElement>(".tag-tooltip-label");
  if (!label) return;
  const formulas = [...label.querySelectorAll<HTMLElement>(".tag-formula")];
  for (const formula of formulas) formula.style.zoom = "";
  const available = label.getBoundingClientRect().width;
  const widths = formulas.map(formula => formula.getBoundingClientRect().width);
  formulas.forEach((formula, index) => {
    if (available > 0 && widths[index] > available) formula.style.zoom = String((available - 1) / widths[index]);
  });
}

export function IconTooltipLayer() {
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const activeTargetRef = useRef<HTMLElement | null>(null);
  const tooltipElementRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);

  const visible = tooltip !== null;
  useLayoutEffect(() => {
    const element = tooltipElementRef.current;
    if (!element || !visible) return;
    if (typeof element.showPopover === "function") {
      element.popover = "manual";
      try { element.showPopover(); } catch { /* Already in the top layer. */ }
    }
    return () => {
      if (typeof element.hidePopover === "function") {
        try { element.hidePopover(); } catch { /* Already closed. */ }
      }
    };
  }, [visible]);

  useLayoutEffect(() => {
    const element = tooltipElementRef.current;
    if (!element || !tooltip) return;
    element.style.marginLeft = "0px";
    element.style.marginTop = "0px";
    if (tooltip.variant === "tag") fitTagFormulas(element);
    const rect = element.getBoundingClientRect();
    // macOS draws its window buttons over the title bar, above anything the page shows there, so a tooltip that
    // would rise into the title bar opens below its control instead.
    const target = activeTargetRef.current;
    const titlebar = document.querySelector(".app-titlebar");
    if (tooltip.placement === "top" && target && titlebar && rect.top < titlebar.getBoundingClientRect().bottom) {
      setTooltip({ ...tooltip, top: target.getBoundingClientRect().bottom + 8, placement: "bottom" });
      return;
    }
    const viewportInset = 8;
    const horizontalNudge = rect.left < viewportInset
      ? viewportInset - rect.left
      : rect.right > window.innerWidth - viewportInset
        ? window.innerWidth - viewportInset - rect.right
        : 0;
    const verticalNudge = rect.top < viewportInset
      ? viewportInset - rect.top
      : rect.bottom > window.innerHeight - viewportInset
        ? window.innerHeight - viewportInset - rect.bottom
        : 0;
    element.style.marginLeft = `${horizontalNudge}px`;
    element.style.marginTop = `${verticalNudge}px`;
  }, [tooltip]);

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = null;
    };

    const restoreTitle = (target: HTMLElement | null) => {
      if (!target?.dataset.chalkLeeTooltip) return;
      // A running task can report a new step while its tooltip is open.
      if (!target.hasAttribute("title")) target.title = target.dataset.chalkLeeTooltip;
      delete target.dataset.chalkLeeTooltip;
    };

    const resolveTarget = (node: EventTarget | null) => {
      if (!(node instanceof Element)) return null;
      return node.closest<HTMLElement>("[data-overflow-tooltip], button[title], a[title], label[title], .tree-row-star[title], .app-select-remove[title], .sidebar-pane-workspace.remote[title], .workspace-remote-label[title]");
    };

    const tooltipFor = (target: HTMLElement): TooltipState => {
      const rect = target.getBoundingClientRect();
      const filename = target.dataset.overflowTooltip;
      const label = filename ?? (target.title || target.dataset.chalkLeeTooltip || "");
      const variant = target.querySelector(".tag-formula") ? "tag" : filename !== undefined || target.matches(".conversion-task-file") ? "filename" : "default";
      const menu = target.closest<HTMLElement>(".app-select-menu");
      if (menu) {
        const menuRect = menu.getBoundingClientRect();
        return menuRect.right > window.innerWidth / 2
          ? { label, left: menuRect.left - 8, top: rect.top + rect.height / 2, placement: "left", variant }
          : { label, left: menuRect.right + 8, top: rect.top + rect.height / 2, placement: "right", variant };
      }
      if (target.closest(".workspace-side-rail")) {
        return { label, left: rect.left - 8, top: rect.top + rect.height / 2, placement: "left", variant };
      }
      if (target.closest(".complete-activity-rail")) {
        return { label, left: rect.right + 8, top: rect.top + rect.height / 2, placement: "right", variant };
      }
      if (target.closest(".app-titlebar, .window-controls, .complete-topbar, .sidebar-pane-header")) {
        return { label, left: rect.left + rect.width / 2, top: rect.bottom + 8, placement: "bottom", variant };
      }
      // Inspector rows keep left placement; paper floating toolbars keep top placement.
      if (target.closest(".workspace-inspector, .conversion-task-file, .conversion-task-row")) {
        return { label, left: rect.left - 8, top: rect.top + rect.height / 2, placement: "left", variant };
      }
      return { label, left: rect.left + rect.width / 2, top: rect.top - 8, placement: "top", variant };
    };

    const show = (target: HTMLElement) => {
      if (activeTargetRef.current === target) return;
      clearTimer();
      restoreTitle(activeTargetRef.current);
      activeTargetRef.current = null;
      setTooltip(null);
      const overflowLabel = target.dataset.overflowTooltip;
      // A menu's row answers anywhere along it for its name, which is what gets cut short.
      const text = target.matches(".app-select-option") ? target.querySelector("span") ?? target : target;
      if (overflowLabel !== undefined) {
        // Math glyphs can extend past their layout box even when the full name fits.
        const line = text.querySelector(".tag-math-line");
        if (line ? !line.hasAttribute("data-clipped") : text.scrollWidth <= text.clientWidth && text.scrollHeight <= text.clientHeight + 1) return;
      }
      const label = overflowLabel ?? target.title;
      if (!label) return;
      activeTargetRef.current = target;
      if (target.title) {
        target.dataset.chalkLeeTooltip = target.title;
        target.removeAttribute("title");
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (target.isConnected) setTooltip(tooltipFor(target));
      }, 320);
    };

    const hide = (target?: HTMLElement | null) => {
      if (target && activeTargetRef.current !== target) return;
      clearTimer();
      restoreTitle(activeTargetRef.current);
      activeTargetRef.current = null;
      setTooltip(null);
    };

    const onPointerOver = (event: PointerEvent) => {
      // What is being dragged needs no words, and they would cover what it changes.
      if (event.buttons) return;
      const target = resolveTarget(event.target);
      if (target) show(target);
    };
    const onPointerOut = (event: PointerEvent) => {
      const target = activeTargetRef.current;
      if (!target || !(event.target instanceof Node) || !target.contains(event.target)) return;
      if (event.relatedTarget instanceof Node && target.contains(event.relatedTarget)) return;
      hide(target);
    };
    const onPointerDown = () => hide();
    const onFocusIn = (event: FocusEvent) => {
      const target = resolveTarget(event.target);
      if (target) show(target);
    };
    const onFocusOut = (event: FocusEvent) => hide(resolveTarget(event.target));
    const reposition = (event: Event) => {
      const target = activeTargetRef.current;
      if (!target) return;
      if (!target.isConnected) return hide();
      if (timerRef.current !== null) return;
      const next = tooltipFor(target);
      setTooltip(current => event.type !== "resize" && current && current.left === next.left && current.top === next.top &&
        current.label === next.label && current.placement === next.placement && current.variant === next.variant ? current : next);
    };

    // Typing can take away the row under a resting pointer, which then never leaves it.
    const onTyping = () => {
      window.requestAnimationFrame(() => { if (activeTargetRef.current && !activeTargetRef.current.isConnected) hide(); });
    };

    document.addEventListener("pointerover", onPointerOver, true);
    document.addEventListener("pointerout", onPointerOut, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    document.addEventListener("keydown", onTyping, true);
    document.addEventListener("input", onTyping, true);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      clearTimer();
      restoreTitle(activeTargetRef.current);
      document.removeEventListener("pointerover", onPointerOver, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
      document.removeEventListener("keydown", onTyping, true);
      document.removeEventListener("input", onTyping, true);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, []);

  if (!tooltip) return null;
  return <div ref={tooltipElementRef} className="complete-icon-tooltip" data-placement={tooltip.placement} data-variant={tooltip.variant} role="tooltip" style={{ left: tooltip.left, top: tooltip.top }}>
    {tooltip.variant === "tag" ? <span className="tag-tooltip-label"><TagNameContent text={tooltip.label} /></span> : tooltip.label}
  </div>;
}
