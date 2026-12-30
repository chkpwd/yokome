/** How the page behaves in a browser where nothing else has been chosen. */

export const THEME_IDS = ["blackboard", "latte", "frappe", "macchiato", "mocha"] as const;
export const FONT_IDS = ["blackboard", "textbook", "novel", "clear", "round"] as const;

export interface PageDefaults {
  theme: (typeof THEME_IDS)[number];
  font: (typeof FONT_IDS)[number];
  autoFollow: boolean;
  keyboard: boolean;
}

export const BUILT_IN: PageDefaults = { theme: "blackboard", font: "blackboard", autoFollow: true, keyboard: true };
