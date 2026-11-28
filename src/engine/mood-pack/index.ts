import { DELIGHTED_LINES, HAPPY_LINES } from "./linesHappy.ts";
import { CONTENT_LINES, NEUTRAL_LINES } from "./linesCalm.ts";
import { ANNOYED_LINES, ANGRY_LINES, FURIOUS_LINES } from "./linesAngry.ts";

export type MoodId =
  | "delighted"
  | "happy"
  | "content"
  | "neutral"
  | "annoyed"
  | "angry"
  | "furious";

export interface MoodDefinition {
  id: MoodId;
  label: string;
  index: number;
  intensity: number;
  blurb: string;
  color: string;
  soft: string;
  ink: string;
  emoji: string;
}

export interface Line {
  id: string;
  mood: MoodId;
  moodLabel: string;
  intensity: number;
  text: string;
}

export const PACK = {
  name: "Aqua Line Pack 002",
  shortName: "PACK 002",
  version: "2.0.0",
  count: 500,
  author: "Aquaslop community pack",
  license: "Fan-made · free to use in the project",
} as const;

export const MOODS: MoodDefinition[] = [
  {
    id: "delighted",
    label: "Delighted",
    index: 0,
    intensity: 1,
    blurb: "Sunshine with no filter. Party tricks, self-praise, and unreasonable optimism.",
    color: "#F2C94C",
    soft: "#FCF3D2",
    ink: "#5A4308",
    emoji: "☀️",
  },
  {
    id: "happy",
    label: "Happy",
    index: 1,
    intensity: 2,
    blurb: "Warm and chatty. Good bread, better company, and a little light mischief.",
    color: "#9ACD68",
    soft: "#EDF6DF",
    ink: "#334A1C",
    emoji: "🌿",
  },
  {
    id: "content",
    label: "Content",
    index: 2,
    intensity: 3,
    blurb: "Low stakes, high comfort. Tea, naps, and a perfectly decent afternoon.",
    color: "#62CFC3",
    soft: "#DFF4F0",
    ink: "#17463F",
    emoji: "🌤️",
  },
  {
    id: "neutral",
    label: "Neutral",
    index: 3,
    intensity: 4,
    blurb: "Flat and factual. Half-listening, fully hungry, waiting for something to happen.",
    color: "#91A9B7",
    soft: "#E9EFF2",
    ink: "#2A414D",
    emoji: "🫧",
  },
  {
    id: "annoyed",
    label: "Annoyed",
    index: 4,
    intensity: 5,
    blurb: "Pointed remarks and unfinished chores. The eyebrows have gone up.",
    color: "#EBA44F",
    soft: "#FBEEDC",
    ink: "#593507",
    emoji: "🌩️",
  },
  {
    id: "angry",
    label: "Angry",
    index: 5,
    intensity: 6,
    blurb: "The gloves are off. Direct, loud, and absolutely not accepting excuses.",
    color: "#E4704F",
    soft: "#FAE4DD",
    ink: "#5D1F0F",
    emoji: "🔥",
  },
  {
    id: "furious",
    label: "Furious",
    index: 6,
    intensity: 7,
    blurb: "Maximum storm. Short sentences. A goddess at the end of her very long rope.",
    color: "#D84654",
    soft: "#F8DFE2",
    ink: "#5C1119",
    emoji: "⚡",
  },
];

export const MOOD_BY_ID = Object.fromEntries(MOODS.map((m) => [m.id, m])) as Record<
  MoodId,
  MoodDefinition
>;

const LINE_GROUPS: { mood: MoodId; lines: string[] }[] = [
  { mood: "delighted", lines: DELIGHTED_LINES },
  { mood: "happy", lines: HAPPY_LINES },
  { mood: "content", lines: CONTENT_LINES },
  { mood: "neutral", lines: NEUTRAL_LINES },
  { mood: "annoyed", lines: ANNOYED_LINES },
  { mood: "angry", lines: ANGRY_LINES },
  { mood: "furious", lines: FURIOUS_LINES },
];

let runningIndex = 0;

export const LINES: Line[] = LINE_GROUPS.flatMap((group) => {
  const mood = MOOD_BY_ID[group.mood];
  return group.lines.map((text) => {
    runningIndex += 1;
    return {
      id: `AQX-${String(runningIndex).padStart(3, "0")}`,
      mood: group.mood,
      moodLabel: mood.label,
      intensity: mood.intensity,
      text,
    };
  });
});

export const TOTAL_LINES = LINES.length;

export const LINES_BY_MOOD: Record<MoodId, Line[]> = MOODS.reduce(
  (acc, mood) => {
    acc[mood.id] = LINES.filter((line) => line.mood === mood.id);
    return acc;
  },
  {} as Record<MoodId, Line[]>,
);

export const MOOD_COUNTS: Record<MoodId, number> = MOODS.reduce(
  (acc, mood) => {
    acc[mood.id] = LINES_BY_MOOD[mood.id].length;
    return acc;
  },
  {} as Record<MoodId, number>,
);

export const UNIQUE_LINE_COUNT = new Set(LINES.map((line) => line.text.toLowerCase())).size;
