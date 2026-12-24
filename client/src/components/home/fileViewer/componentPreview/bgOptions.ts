export type BgKey = "white" | "light" | "gray" | "dark" | "checker";

export interface BgOption {
  key: BgKey;
  label: string;
  /** CSS-класс из ComponentPreview.module.css / InlineSvgPreview.module.css */
  cssKey: string;
  /** Цвет для подстановки в iframe srcdoc. "checker" — особый случай */
  iframeColor: string;
}

export const BG_OPTIONS: BgOption[] = [
  { key: "white",   label: "White",    cssKey: "bgWhite",   iframeColor: "#ffffff" },
  { key: "light",   label: "Light",  cssKey: "bgLight",   iframeColor: "#f0f0f0" },
  { key: "gray",    label: "Gray",    cssKey: "bgGray",    iframeColor: "#808080" },
  { key: "dark",    label: "Dark",   cssKey: "bgDark",    iframeColor: "#1a1a1a" },
  { key: "checker", label: "Checkerboard", cssKey: "bgChecker", iframeColor: "checker" },
];
