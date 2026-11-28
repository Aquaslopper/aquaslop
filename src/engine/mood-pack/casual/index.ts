import { ANNOYED } from "./annoyed.ts";
import { BORED } from "./bored.ts";
import { CONTENT } from "./content.ts";
import { DELIGHTED } from "./delighted.ts";
import { ECSTATIC } from "./ecstatic.ts";
import { FURIOUS } from "./furious.ts";
import { PLAYFUL } from "./playful.ts";
import { PLEASED } from "./pleased.ts";
import { RESTLESS } from "./restless.ts";
import { SULKY } from "./sulky.ts";
import type { CasualLine } from "./types.ts";

export type CasualMoodId =
  | "ecstatic"
  | "delighted"
  | "pleased"
  | "content"
  | "playful"
  | "bored"
  | "restless"
  | "annoyed"
  | "sulky"
  | "furious";

export const CASUAL_MOOD_IDS: CasualMoodId[] = [
  "ecstatic",
  "delighted",
  "pleased",
  "content",
  "playful",
  "bored",
  "restless",
  "annoyed",
  "sulky",
  "furious",
];

export const CASUAL_LINES_BY_MOOD: Record<CasualMoodId, CasualLine[]> = {
  ecstatic: ECSTATIC,
  delighted: DELIGHTED,
  pleased: PLEASED,
  content: CONTENT,
  playful: PLAYFUL,
  bored: BORED,
  restless: RESTLESS,
  annoyed: ANNOYED,
  sulky: SULKY,
  furious: FURIOUS,
};

export const CASUAL_LINES: CasualLine[] = CASUAL_MOOD_IDS.flatMap((mood) => CASUAL_LINES_BY_MOOD[mood]);
export const CASUAL_LINE_COUNTS = Object.fromEntries(
  CASUAL_MOOD_IDS.map((mood) => [mood, CASUAL_LINES_BY_MOOD[mood].length]),
) as Record<CasualMoodId, number>;
export const UNIQUE_CASUAL_LINE_COUNT = new Set(CASUAL_LINES.map((line) => line.text.toLowerCase())).size;
