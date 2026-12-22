import type { SVGProps } from "react";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 102 22" xmlns="http://www.w3.org/2000/svg">
      <text
        x="0"
        y="17"
        fill="currentColor"
        fontFamily="system-ui, sans-serif"
        fontSize="21"
        fontWeight="800"
        letterSpacing="-0.8"
        textLength="101"
        lengthAdjust="spacingAndGlyphs"
      >
        {/* oxlint-disable-next-line t3code/no-untranslated-copy -- product wordmark */}
        Agentville
      </text>
    </svg>
  );
}
