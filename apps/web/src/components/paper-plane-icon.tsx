import type { ComponentProps } from "react";

/**
 * "Paper Plane Send" (Gui Glyphs, wishforge.games, CC BY) — same path as src/assets/icons/paper-plane-send.svg.
 * Credit lives in docs/third-party-notices.md, never in the interface.
 */
export function PaperPlaneIcon({ size = 16, ...props }: Omit<ComponentProps<"svg">, "width" | "height"> & { size?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      data-icon="paper-plane"
      {...props}
    >
      <path d="M29.3,2.6c-0.3-0.2-0.7-0.3-1-0.2L3,11.7c-0.4,0.1-0.7,0.5-0.7,0.9c0,0.4,0.3,0.8,0.7,0.9l10.2,3.8l10-10c0.4-0.4,1-0.4,1.4,0s0.4,1,0,1.4l-9.8,9.8l6.6,10.6c0.2,0.3,0.5,0.5,0.8,0.5c0.1,0,0.1,0,0.2,0c0.4-0.1,0.7-0.4,0.8-0.7l6.2-25.2C29.7,3.3,29.6,2.9,29.3,2.6z" />
    </svg>
  );
}
