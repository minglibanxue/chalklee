/** iPadOS presents itself as a Mac but has touch. */
export const isIPad = (userAgent = navigator.userAgent, touchPoints = navigator.maxTouchPoints ?? 0) =>
  /iPad/.test(userAgent) || /Macintosh/.test(userAgent) && touchPoints > 1;

/** On an iPad or iPhone, swiping down leaves full screen and a page cannot stop it. */
export const swipeLeavesFullscreen = () => isIPad() || /iPhone/.test(navigator.userAgent);

/** The browser editor on a tablet or phone, worked with fingers; an iPad with a trackpad still counts. */
export const isTouchBrowser = () => Boolean(window.chalkLee?.browser) && window.matchMedia("(pointer: coarse)").matches;

/** How far the wheel turns for a pinch, so the paper grows as much as the fingers spread (see wheelZoomPercent). */
export const pinchWheelDelta = (from: number, to: number) => -Math.log(to / from) / .001;

type PinchEvent = UIEvent & { scale: number; clientX: number; clientY: number };

/**
 * Fits the browser editor to the screen it is on. The app is as tall as what can be seen: without Safari's address bar,
 * and above the on-screen keyboard while one is open. Two fingers zoom the paper, original or whiteboard under them, as
 * a trackpad does, and never the page itself, which would put the app's edges out of reach.
 */
export function fitTouchScreen() {
  const root = document.documentElement, visible = window.visualViewport;
  const fit = () => {
    if (!visible || Math.abs(visible.scale - 1) > .01) return;
    root.style.setProperty("--cm-app-height", `${visible.height}px`);
    // The system moves the page up to show what is typed in; fitted above the keyboard, the app needs no moving.
    if (window.scrollX || window.scrollY || visible.offsetTop) window.scrollTo(0, 0);
  };
  if (isTouchBrowser()) {
    fit();
    visible?.addEventListener("resize", fit);
    visible?.addEventListener("scroll", fit);
  }
  // Safari's own events; other browsers on a computer already send a pinch as a wheel with Ctrl.
  let scale = 1;
  const options = { passive: false, capture: true };
  document.addEventListener("gesturestart", event => { event.preventDefault(); scale = 1; }, options);
  document.addEventListener("gestureend", event => event.preventDefault(), options);
  document.addEventListener("gesturechange", event => {
    event.preventDefault();
    const pinch = event as PinchEvent;
    if (!(pinch.scale > 0) || pinch.scale === scale) return;
    const deltaY = pinchWheelDelta(scale, pinch.scale);
    scale = pinch.scale;
    event.target?.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY, clientX: pinch.clientX, clientY: pinch.clientY }));
  }, options);
}
