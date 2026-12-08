// Docked slide used when another monitor sits left of the dock edge.
// Moving the native window there would draw it on that monitor, so the
// window stays put and the page slides out of its own left edge instead.
// The native side (src-tauri/src/overlay_slide.rs) owns timing and visibility.

// Matches the native smoothstep easing.
const EASE = "cubic-bezier(0.45, 0, 0.55, 1)";
const OUTSIDE = "translateX(-100vw)";

let generation = 0;

function settle(style: CSSStyleDeclaration) {
  // A lasting transform would become the containing block for fixed elements.
  style.transition = "";
  style.transform = "";
}

function slide(shown: boolean, durationMs: number) {
  const style = document.body.style;
  const current = ++generation;
  if (shown && !style.transform) {
    // Start outside, even if the page was reset while hidden.
    style.transition = "none";
    style.transform = OUTSIDE;
  }
  const start = () => {
    if (current !== generation) return;
    // Commit the start position so the change below transitions from it.
    void document.body.offsetWidth;
    style.transition = `transform ${durationMs}ms ${EASE}`;
    style.transform = shown ? "translateX(0)" : OUTSIDE;
    if (shown) {
      window.setTimeout(() => {
        if (current === generation) settle(style);
      }, durationMs + 20);
    }
  };
  // A hidden WebView does not render. Start once it paints again so the
  // slide-in is not already over by its first visible frame.
  if (shown) requestAnimationFrame(start);
  else start();
}

function reset() {
  generation++;
  settle(document.body.style);
}

declare global {
  interface Window {
    __overlaySlide?: { slide: typeof slide; reset: typeof reset };
  }
}

window.__overlaySlide = { slide, reset };

export {};
