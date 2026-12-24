// Canvas and Monaco require resolved colors instead of CSS var() expressions.
export function readPalette() {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string) => style.getPropertyValue("--" + name).trim();
  return {
    graphCall: read("graph-call"),
    grid: read("graph-grid"),
    canvas: read("canvas"),
    panel: read("panel"),
    text: read("text"),
    muted: read("muted"),
    border: read("border"),
    accent: read("accent"),
    selected: read("selected"),
    info: read("info"),
    infoBg: read("info-bg"),
    warning: read("warning"),
    warningBg: read("warning-bg"),
    success: read("success"),
    successBg: read("success-bg"),
    error: read("error"),
    errorBg: read("error-bg"),
    purple: read("purple"),
    purpleBg: read("purple-bg"),
    sans: read("sans"),
    mono: read("mono"),
  };
}
