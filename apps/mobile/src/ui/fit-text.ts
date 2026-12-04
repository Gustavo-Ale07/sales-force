/**
 * Props of a value that must stay on ONE line, shrinking its font instead of breaking in the middle of a number (R$ amounts of
 * cards, totals and lists). Spread on the `Text`; the style of the `Text` also needs `flexShrink: 1` when it sits in a row.
 */
export const FIT_ONE_LINE = { numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0.5 } as const;
