import type { ComponentProps } from "react";

/** Paper plane with its fold line; drawn here because the stock "send" glyph reads as a play button at small sizes. */
export function PaperPlaneIcon({ size = 16, ...props }: Omit<ComponentProps<"svg">, "width" | "height"> & { size?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-icon="paper-plane"
      {...props}
    >
      <path d="M10 14 21 3" />
      <path d="m21 3-6.5 18a.55.55 0 0 1-1 0L10 14l-7-3.5a.55.55 0 0 1 0-1L21 3Z" />
    </svg>
  );
}
