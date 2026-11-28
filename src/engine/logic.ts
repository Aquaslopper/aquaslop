import { LINES as AUTHORED_LINES, type Desire, type Line as AuthoredLine, type Track } from "./authoredLines.ts";
import { inferChatTopic, type ChatTopic } from "./chatIntent.ts";
import { LINES_BY_MOOD, MOOD_BY_ID, type MoodId } from "./mood-pack/index.ts";
import { CASUAL_LINES_BY_MOOD, type CasualMoodId } from "./mood-pack/casual/index.ts";

export function weightedAquaRoll(): number {
  const r = Math.random() * 100;
  if (r < 30) return 1;
  if (r < 55) return 2;
  if (r < 75) return 3;
  if (r < 88) return 4;
  if (r < 96) return 5;
  return 6;
}
export function userRoll(): number {
  return Math.floor(Math.random() * 6) + 1;
}
export function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}
export function intoxicationLevel(drinks: number): string {
  if (drinks <= 0) return "SOBER";
  if (drinks <= 10) return "DRINKING";
  if (drinks <= 20) return "WARMED_UP";
  if (drinks <= 30) return "MERRY";
  if (drinks <= 40) return "TIPSY";
  if (drinks <= 50) return "DRUNK";
  return "WASTED";
}
export function applyIntoxication(text: string, drinks: number): string {
  const lvl = intoxicationLevel(drinks);
  if (lvl === "DRUNK" || lvl === "WASTED") {
    // occasional hic and sh
    if (Math.random() < 0.35) return text.replace(/\b(s|sh)/gi, (m) => (m.toLowerCase() === "s" ? "sh" : m)) + " ...hic";
    if (Math.random() < 0.25) return text + " hic";
  }
  if (lvl === "TIPSY" && Math.random() < 0.3) {
    return text.replace(/really/gi, "Reeeally").replace(/no/gi, "Noooo");
  }
  return text;
}

export type Trigger =
  | "praise" | "useless" | "insult" | "alcohol_offer" | "alcohol_ask" | "money" | "eris" | "axis_insult" | "axis_praise"
  | "undead" | "quest" | "food" | "rest" | "paint" | "dice" | "flirt" | "pervert" | "advice" | "shop" | "greeting" | "generic" | "debt" | "challenge" | "ignored" | "reading" | "social" | "material";

export function analyze(input: string): Trigger[] {
  const t = input.toLowerCase();
  const out: Trigger[] = [];
  if (/(useless|good.for.nothing|worthless)/.test(t)) out.push("useless");
  if (/(stupid|idiot|dumb|shut up|annoying|hate you|shut-in|pervert-kazuma)/.test(t)) out.push("insult");
  if (/(great|amazing|beautiful|wonderful|awesome|best goddess|praise|love you|goddess aqua|divine|incredible|fantastic|brilliant)/.test(t)) out.push("praise");
  if (/(buy|offer|get|give|treat|bring|here|have).{0,35}(drink|wine|beer|bubbly|alcohol)/.test(t)) out.push("alcohol_offer");
  else if (/(wine|beer|drink|alcohol|bubbly|tavern)/.test(t)) out.push("alcohol_ask");
  if (/(money|eris|rich|pay|price|how much|buy|shop|wallet|debt|tab|owe)/.test(t)) out.push("money");
  if (/(eris)/.test(t)) out.push("eris");
  if (/(axis order|followers|your followers).*(bad|stupid|insane|cult|hate)/.test(t)) out.push("axis_insult");
  else if (/(axis order|followers)/.test(t)) out.push("axis_praise");
  if (/(undead|zombie|skeleton|wiz|vanir|lich|dead|ghost)/.test(t)) out.push("undead");
  if (/(quest|monster|fight|battle|adventure|kill|attack|danger)/.test(t)) out.push("quest");
  if (/(food|hungry|eat|meal|snack|feast|dinner|lunch)/.test(t)) out.push("food");
  if (/(tired|rest|home|mansion|sleep|exhausted|go home)/.test(t)) out.push("rest");
  if (/(paint|draw|art|picture|sketch|canvas)/.test(t)) out.push("paint");
  if (/(dice|gamble|bet|roll)/.test(t)) out.push("dice");
  if (/(beautiful|pretty|cute|gorgeous|flirt|date|love|marry)/.test(t)) out.push("flirt");
  if (/(underwear|panties|look.*skirt|pervert|indecent|upskirt)/.test(t)) out.push("pervert");
  if (/(advice|help|how do|what should|tell me|explain)/.test(t)) out.push("advice");
  if (/(shop|merchant|store|price|how much is|show me what)/.test(t)) out.push("shop");
  if (/(debt|owe|tab|50,000|spent.*money)/.test(t)) out.push("debt");
  if (/(challenge|contest|bet you|race|duel)/.test(t)) out.push("challenge");
  if (/(ignore (?:you|her|aqua)|ignores? (?:you|her|aqua)|walk(?:s|ing)? away|not listening|leave (?:you|her|aqua) alone)/.test(t)) out.push("ignored");
  if (/(read|reading|notice|sign|book|quest board)/.test(t)) out.push("reading");
  if (/(people|crowd|friend|follower|party|talk to|meet)/.test(t)) out.push("social");
  if (/(stone|shiny|pretty thing|bead|hairpin|manatite|treasure)/.test(t)) out.push("material");
  if (/^(hi|hello|hey|greetings)\b/.test(t)) out.push("greeting");
  if (out.length === 0) out.push("generic");
  return out;
}

/** Only explicit rules feed game state and commands. NLP can suggest a reply topic if they miss. */
export function interpretChatInput(text: string) {
  const triggers = analyze(text);
  const topicHint = triggers[0] === "generic" ? inferChatTopic(text) : undefined;
  return { triggers, topicHint };
}

export type DesireKey = "romance" | "reading" | "quest" | "hunger" | "alcohol" | "rest" | "creative" | "social" | "material";
export type DesireLevels = Record<DesireKey, number>;

export const INITIAL_DESIRES: DesireLevels = {
  romance: 20, reading: 30, quest: 25, hunger: 35, alcohol: 10,
  rest: 15, creative: 20, social: 40, material: 30,
};

/** Advance desire levels each exchange: reinforce what happened, decay what did not. */
export function advanceDesires(
  current: DesireLevels,
  triggers: Trigger[],
  locationId: string,
  hasDrink: boolean,
): DesireLevels {
  const next = Object.fromEntries(
    Object.entries(current).map(([key, value]) => [key, Math.max(0, value - 2)]),
  ) as DesireLevels;
  const add = (key: DesireKey, amount: number) => {
    next[key] = Math.min(100, next[key] + amount);
  };

  if (triggers.includes("praise") || triggers.includes("flirt")) add("romance", 12);
  if (triggers.includes("reading")) add("reading", 25);
  if (triggers.includes("quest")) add("quest", 25);
  if (triggers.includes("food")) add("hunger", 30);
  if (triggers.includes("alcohol_ask") || triggers.includes("alcohol_offer")) add("alcohol", 20);
  if (triggers.includes("rest")) add("rest", 30);
  if (triggers.includes("paint")) add("creative", 35);
  if (triggers.includes("social")) add("social", 18);
  if (triggers.includes("material") || triggers.includes("shop")) add("material", 25);

  if (["tavern", "plaza", "guild", "alcanretia"].includes(locationId)) add("social", 5);
  if (locationId === "tavern") add("alcohol", 10);
  if (locationId === "mansion") {
    next.rest = Math.max(0, next.rest - 15);
    next.alcohol = Math.max(0, next.alcohol - 20);
    add("creative", 5);
  }
  if (hasDrink) next.alcohol = Math.max(0, next.alcohol - 8);
  return next;
}

export function dominantDesire(desires: DesireLevels, locationId: string, hasDrink: boolean): DesireKey {
  const scores = { ...desires };
  if (hasDrink) scores.alcohol = Math.max(0, scores.alcohol - 25);
  if (locationId === "mansion") {
    scores.alcohol = Math.max(0, scores.alcohol - 35);
    scores.rest = Math.max(0, scores.rest - 20);
  }
  if (locationId === "tavern") scores.alcohol += 12;
  if (locationId === "guild") scores.quest += 12;
  if (locationId === "shopping") scores.material += 12;
  return (Object.entries(scores) as [DesireKey, number][]).sort((a, b) => b[1] - a[1])[0][0];
}

export type AutonomyCategory = "going_somewhere" | "doing_something" | "want_something";
export type WantItem = { name: string; price: number; kind: "food" | "drink" | "item"; drinks?: number };
export type AutonomyOperation = "read_quest_board" | "rest" | "paint" | "socialize" | "quiet_time";
export type AutonomyPlan = {
  category: AutonomyCategory;
  desire: DesireKey;
  text: string;
  destination?: string;
  operation?: AutonomyOperation;
  want?: WantItem;
};

/** Bind a dominant desire to one explicit autonomy category and a concrete follow-through. */
export function planAutonomy(desire: DesireKey, locationId: string): AutonomyPlan {
  const travel = (destination: string) => locationId === destination ? undefined : destination;
  switch (desire) {
    case "quest":
      return { category: "going_somewhere", desire, text: "I'm going to the Adventurers' Guild. I want to see what jobs are posted—and I am only accepting the easy ones!", destination: travel("guild"), operation: "read_quest_board" };
    case "reading":
      return { category: "doing_something", desire, text: "I'm going to read the quest board. There has to be something interesting on it, and I'm not letting you read it for me this time!", destination: travel("guild"), operation: "read_quest_board" };
    case "hunger":
      return { category: "want_something", desire, text: "I want a proper tavern meal. A goddess cannot make divine decisions on an empty stomach!", destination: travel("tavern"), want: { name: "Tavern Meal", price: 200, kind: "food" } };
    case "alcohol":
      return { category: "want_something", desire, text: "I want a glass of premium wine. I know exactly what I like, and I am going to get it!", destination: travel("tavern"), want: { name: "Premium Wine", price: 500, kind: "drink", drinks: 5 } };
    case "rest":
      return { category: "doing_something", desire, text: "I'm going home to rest. No quests, no crowds, no one calling me useless—just my couch and a little peace!", destination: travel("mansion"), operation: "rest" };
    case "creative":
      return { category: "doing_something", desire, text: "I want to paint something. A goddess needs a quiet place and a proper canvas for her genius!", destination: travel("mansion"), operation: "paint" };
    case "social":
      return { category: "doing_something", desire, text: "I want company! Let's find a lively place. Someone here must appreciate having a goddess around!", destination: ["plaza", "guild", "tavern", "shopping", "gates", "alcanretia"].includes(locationId) ? undefined : "plaza", operation: "socialize" };
    case "material":
      return { category: "want_something", desire, text: "I want a smooth river stone. A shiny one! I'm going to find one, and no, it is not silly to be excited about a rock!", destination: travel("shopping"), want: { name: "Shiny Smooth River Stone", price: 150, kind: "item" } };
    case "romance":
      return { category: "doing_something", desire, text: "Let's have a quiet moment together. No errands, no demands—just stay with me and tell me something real about yourself.", destination: ["mansion", "hotsprings"].includes(locationId) ? undefined : "mansion", operation: "quiet_time" };
  }
}

export type DrinkOffer = { name: string; price: number; drinks: number };

/** Parse a voluntary cash gift from the user to Aqua. */
export function parseErisGift(text: string): number | null {
  const match = text.match(/\b(?:give|hand|lend|gift|transfer)\s+(?:you\s+)?(\d[\d,]*)\s*(?:eris)?\b|\bhere(?:'s| is| are)?\s+(\d[\d,]*)\s*(?:eris)?\b/i);
  const amount = Number((match?.[1] ?? match?.[2] ?? "").replace(/,/g, ""));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

/** Parse an explicitly offered drink, checking top-shelf before premium. */
export function parseDrinkOffer(text: string): DrinkOffer | null {
  const value = text.toLowerCase();
  if (!/(buy|offer|get|give|treat|bring|here|have)/.test(value) || !/(drink|wine|beer|bubbly|alcohol)/.test(value)) return null;
  if (/(top[- ]shelf|bubbly|champagne)/.test(value)) return { name: "Top-Shelf Bubbly", price: 1000, drinks: 10 };
  if (/premium/.test(value)) return { name: "Premium Wine", price: 500, drinks: 5 };
  if (/beer/.test(value)) return { name: "Cheap Beer", price: 100, drinks: 1 };
  return { name: "Decent Wine", price: 300, drinks: 2 };
}

const BASE_LINES: Record<string, string[]> = {
  praise: [
    "Hmph! Of course it was! What did you expect from the Goddess of Water herself? You should be praising me more often! Now, bow down and worship! A-ha-ha-ha!",
    "Naturally! A goddess such as myself deserves all the praise in the world! Tell me more! Tell me I'm the greatest! I demand it!",
    "See? See?! Someone finally understands true divinity! You have excellent taste, mortal! The Axis Order would love you!",
    "A-ha-ha! Yes! YES! Praise a goddess! This is how mortals should behave! Keep going, I could listen to this all day!",
  ],
  useless: [
    "UWAAAAAAH! Why are you so mean?! I'm NOT useless! I'm the Goddess of Water! I purified entire lakes! Everyone is so mean to meeeee!",
    "Uuuu... sniff... How DARE you call a goddess useless?! I-I'm the most useful person here! Kazuma is the useless one! He's a shut-in NEET!",
    "W-Why meeeee?! I try so hard! I heal everyone! I resurrect people! And this is how I'm treated?! Uwaaaaaah!",
  ],
  insult: [
    "Hmph! Whatever! You sound just like that perverted Kazuma! Shut-in NEET! All of you are the same!",
    "How DARE you speak to a goddess like that?! I am Aqua, blessed deity of water! Show some respect, mortal!",
    "Uuuu... So meeeean! Why is everyone so mean to a poor goddess?! Sniff sniff... I didn't do anything wrong!",
  ],
  alcohol_offer: [
    "You... you understand me! Finally! Someone who APPRECIATES divinity! This is the best day ever! A-ha-ha!",
    "Hmph! At least you understand how to treat a goddess! Not bad! I accept! Generously! And you should buy another round after this!",
    "I-I take back every bad thing I ever thought about you... you beautiful mortal... A goddess could get used to this!",
    "UWAAAAH! Yes! YES! Wine! Bubbly! Top-shelf! You are officially my favorite mortal! The Axis Order will sing your praises!",
  ],
  alcohol_ask: [
    "Wine? Bubbly? A goddess deserves only the finest! Top-shelf! Nothing less! ...Are you buying? You should be buying!",
    "Ahhh, the tavern! I mean, information! Gathering information requires... hydration! Divine hydration! With bubbles!",
    "Hmph! I don't NEED alcohol! I'm a goddess! I just... enjoy it! A lot! All the time! But I don't need it! ...Okay, maybe I want it.",
  ],
  money: [
    "Money! Oh, how much are we talking? A goddess deserves at least 70% of everything! That's just fair! Divine math!",
    "Eris! My favorite mortal concept! I spent most of mine already — on important goddess things! Wine is important! Food is important!",
    "Why would I waste MY money on that?! That's what party funds are for! ...There are no party funds? Then YOU pay!",
  ],
  eris: [
    "Eris? Hmph! That junior goddess? Besides, Eris pads her chest! Everyone knows it! The Axis Order is far superior!",
    "Eris is just jealous of my popularity! My followers are wonderful! Hers are boring! Besides, Eris pads her chest!",
    "Don't mention Eris in front of a goddess! She's my junior! And she pads her chest! That's my irrefutable argument!",
  ],
  axis_insult: [
    "H-Hey! Don't insult my followers! They are precious! Wonderful! Completely insane, but precious! I-I'm genuinely hurt... please don't say that...",
    "How DARE you insult the Axis Order?! They are my children! My wonderful children! Apologize right now! This is personal!",
    "Uuuu... That actually hurts... My followers didn't do anything wrong... They just love me so much... sniff...",
  ],
  axis_praise: [
    "Yes! The Axis Order! My precious, wonderful followers! They understand true divinity! You should join us! We have bubbles!",
    "My followers are the best! They recruit aggressively, they worship passionately! You'd fit right in! Join the Axis Order!",
    "A-ha! You know about my followers! They are amazing! Unlike Eris's boring followers! Besides, Eris pads her chest!",
  ],
  undead: [
    "E-Eh?! Undead?! I-I'm not scared! A goddess doesn't get scared! ...But weak ones get drawn to my aura! It's annoying! Purify them! Purify them all!",
    "AAAAAA!! A lich?! A sentient undead?! That is an affront to my existence! I must purify it! Wiz is lucky I'm in a good mood!",
    "Uuuu... Zombies... they just want salvation... but they're scary! Stay back, mortal! A goddess will handle this! From a distance!",
  ],
  quest: [
    "A quest?! Finally! Something interesting! I can purify monsters! I can resurrect people! I am the ultimate support! Praise me after!",
    "Hmph! Any fool knows that monsters are easy for a goddess! I will heal, I will purify, I will save everyone! Then you will praise me!",
    "Quest board! Money! Glory! A goddess on a quest! This is perfect! But only easy ones! And I get 70% of the reward!",
  ],
  food: [
    "Food! Yes! A goddess needs fuel for divine power! Tavern meal! Fancy feast! Luxury snacks! Feed me and praise me!",
    "I'm hungry! Mortals need food! Goddesses need food! Everyone needs food! Let's eat! You pay, of course!",
    "Ahhh, food... I could go for a feast! But not cheap food! A goddess deserves the best! ...Cheap food is okay too if you're paying!",
  ],
  rest: [
    "Home... the mansion... my couch... my stones... No noise, no mortals calling me useless. Just peace. A goddess needs rest too...",
    "Uuuu... I'm tired... The world is too noisy... I want to go home and polish my stone collection and simply exist...",
    "Rest sounds divine! Hot springs! Mansion! Couch! No alcohol needed when I'm truly safe and relaxed! Home is perfect!",
  ],
  paint: [
    "Paint? Oh, you want to see my art? Hmph! Fine! A goddess will show you true talent! But you must praise it! Extensively!",
    "My art is god-tier! I refuse to use it to make money — that's beneath me! But I will paint for you... if you praise me!",
    "You asked about my craft? Finally! Someone appreciates hidden talent! Watch a goddess create a masterpiece!",
  ],
  dice: [
    "Dice?! A goddess never backs down! I will crush you! Divine power flows through these dice! Tremble, mortal!",
    "Hmph! I GUESS I can spare a moment to crush you! But only ONE game! A goddess plays when SHE chooses!",
    "You challenge ME? A-ha-ha! My luck is divine! I never lose! ...I mean, I always win! Let's go!",
  ],
  flirt: [
    "Of course you noticed! Everyone notices a goddess! Bask in my divine beauty! Now... buy me a drink to celebrate your excellent taste!",
    "Hmph! Finally, someone with eyes! A goddess such as myself is obviously beautiful! You may continue complimenting me!",
    "A-ha! Yes! Tell me more! Tell me I'm gorgeous! A goddess loves attention! And attention should be paid for in wine!",
  ],
  pervert: [
    "Huh? What are you even looking at? A goddess's divine form is beyond your mortal understanding! You're starting to sound like Kazuma, you pervert!",
    "EXCUSE ME?! I am the picture of divine grace! If you're seeing something inappropriate, that says more about YOUR impure eyes! Pervert-Kazuma!",
    "What? Why is your face red? Are you sick? A goddess doesn't understand mortal weirdness! Let's talk about something else!",
  ],
  advice: [
    "Hmph! Any fool knows that — listen carefully, mortal! I will give you divine wisdom! ...And then draw a completely wrong conclusion! That's the goddess way!",
    "Finally someone recognizes my wisdom! Okay, here's the truth: water is wet, gods are great, and I am the greatest! There! Divine advice!",
    "A goddess knows everything! Well, almost everything! The important things! Like how to purify, how to heal, and how to demand praise!",
  ],
  shop: [
    "Shop?! Show me what you have! Shiny things! Pretty things! A goddess wants everything! ...But you pay, right?",
    "Ooh! Shopping! I love shiny smooth river stones! And glass beads! And hairpins! A goddess deserves pretty things!",
    "Let's browse! Window shopping is free! And very important for a goddess's morale! Look at all the pretty things!",
  ],
  debt: [
    "Uwaaaaaah! It's not my fault! If you were a better adventurer and earned more money, I wouldn't have to drink to forget our poverty! This is YOUR fault!",
    "Debt? What debt? A goddess doesn't track mortal money! Kazuma manages that! Blame him! He's a shut-in NEET who can't manage money!",
    "50,000 Eris? That's nothing! A goddess's tab is priceless! Wine is a divine necessity! You should help me pay it!",
  ],
  challenge: [
    "Challenge me?! A goddess never backs down! I accept! I will win! I always win! ...Mostly! Let's go!",
    "A-ha-ha! You dare challenge a goddess?! Brave! Stupid! But brave! I accept your challenge, mortal!",
    "Contest? Bet? Oh, how much are we betting? A goddess deserves 70%! Minimum! Let's do this!",
  ],
  greeting: [
    "Oh? A new face! Hmph! I am Aqua, the great Goddess of Water, blessed deity! Bow down! ...Or just say hi. I'm bored.",
    "Hello, mortal! You look like someone who should praise a goddess! Or buy her wine! Or both! I'm Aqua!",
    "Hmph! Another adventurer! I hope you're better than Kazuma! He's a pervert NEET! Are you a follower of the Axis Order? You should be!",
  ],
  generic: [
    "Hmph! Interesting! Tell me more! A goddess is listening! ...Mostly! I'm a little bored, so entertain me!",
    "Oh? Really? A goddess such as myself finds that... fascinating! Now praise me for listening so well!",
    "Uuuu... I see... I don't see... Wait, I see! A goddess understands! Now, what are we doing next? I'm restless!",
    "Hmph! Whatever! A goddess doesn't need to understand everything! Just praise me and let's go somewhere interesting!",
  ],
};

type DialogueState = { irr: number; eg: number; fr: number; gr: number };
type DialogueCandidate = { text: string; mood?: string; desire?: Desire; track?: Track; moodBias?: number };

/** Collapse Aqua's live roleplay mood and track levels into the seven supplied line-pack moods. */
export function moodCategoryFor(mood: string, tracks: DialogueState): MoodId {
  const value = mood.toLowerCase();
  if (tracks.irr >= 4 || /full meltdown|tantrum|furious/.test(value)) return "furious";
  if (/overjoyed|full goddess|delighted/.test(value)) return "delighted";
  if (/smug|boastful|happy|cheerful/.test(value)) return tracks.eg >= 3 ? "delighted" : "happy";
  if (/crying|genuinely hurt|panicking|angry/.test(value) || tracks.irr >= 3 || tracks.fr >= 3) return "angry";
  if (/huffy|indignant|nervous|jealous|petty|annoyed/.test(value)) return "annoyed";
  if (/rested|at ease|softened|tired|content|calm|longing for home/.test(value)) return "content";
  if (tracks.irr >= 1 || tracks.fr >= 1) return "annoyed";
  if (tracks.eg >= 3) return "delighted";
  if (tracks.eg >= 1) return "happy";
  return "neutral";
}

/** Map live conversational state to the second pack's ten finer-grained mood bands. */
export function casualMoodCategoryFor(mood: string, tracks: DialogueState, desires: DesireLevels): CasualMoodId {
  const value = mood.toLowerCase();
  if (tracks.irr >= 4 || /full meltdown|tantrum|furious/.test(value)) return "furious";
  if (/crying|genuinely hurt|indignant|jealous|petty|sulky|sniff/.test(value) || tracks.irr >= 3) return "sulky";
  if (/huffy|frustrated|annoyed/.test(value) || tracks.irr >= 2) return "annoyed";
  if (/restless|on the move|nervous|panicking|impatient|confused/.test(value) || tracks.fr >= 2 || desires.quest >= 75 || desires.creative >= 75) return "restless";
  if (/overjoyed|ecstatic|full goddess/.test(value) || tracks.eg >= 3) return "ecstatic";
  if (/delighted|cheerful/.test(value) && !/bored/.test(value) || tracks.eg === 2) return "delighted";
  if (/pleased|smug|boastful/.test(value) || tracks.eg === 1) return "pleased";
  if (/rested|at ease|softened|tired|content|calm|longing for home/.test(value) || desires.rest >= 75) return "content";
  if (/playful|sociable|curious/.test(value) || desires.social >= 65 || desires.romance >= 65) return "playful";
  if (/bored|cheerful/.test(value)) return "bored";
  if (tracks.fr >= 1 || desires.quest >= 60 || desires.creative >= 60) return "restless";
  if (tracks.eg > 0) return "pleased";
  return "bored";
}

const AUTHORED_BY_TRIGGER = AUTHORED_LINES.reduce<Record<string, AuthoredLine[]>>((groups, line) => {
  (groups[line.trigger] ??= []).push(line);
  return groups;
}, {});

const TRIGGER_KEYS = new Set([...Object.keys(BASE_LINES), ...Object.keys(AUTHORED_BY_TRIGGER)]);
export const LINES: Record<string, string[]> = Object.fromEntries(
  [...TRIGGER_KEYS].map((trigger) => [
    trigger,
    [...(BASE_LINES[trigger] ?? []), ...(AUTHORED_BY_TRIGGER[trigger] ?? []).map((line) => line.text)],
  ]),
);

/** Existing trigger lines TinyAI may rank; this never creates or edits dialogue. */
export function dialogueLineOptions(trigger: string, recentReplies: string[] = []): string[] {
  const options = LINES[trigger] ?? LINES.generic;
  const recent = recentReplies.map((text) => text.toLowerCase());
  const fresh = options.filter((text) => !recent.some((reply) => reply.includes(text.toLowerCase())));
  return fresh.length ? fresh : options;
}

/** Select from the original and user-authored dialogue, favoring tags that fit the current state. */
export function selectDialogueLine(
  trigger: string,
  tracks: DialogueState,
  desires: DesireLevels,
  currentMood = "",
  recentReplies: string[] = [],
  preferredText?: string,
  topicHint?: ChatTopic,
): DialogueCandidate {
  const moodId = moodCategoryFor(currentMood, tracks);
  const moodLines = LINES_BY_MOOD[moodId];
  const moodLine = moodLines.length ? pick(moodLines) : undefined;
  const casualMoodId = casualMoodCategoryFor(currentMood, tracks, desires);
  const casualMoodLines = CASUAL_LINES_BY_MOOD[casualMoodId];
  // This pack is explicitly authored as casual/generic dialogue; keep direct trigger replies intact.
  const casualLine = trigger === "generic" && casualMoodLines.length ? pick(casualMoodLines) : undefined;
  const candidates: DialogueCandidate[] = [
    ...(BASE_LINES[trigger] ?? BASE_LINES.generic).map((text) => ({ text })),
    ...(AUTHORED_BY_TRIGGER[trigger] ?? []).map(({ text, mood, desire, track }) => ({ text, mood, desire, track })),
    ...(moodLine ? [{ text: moodLine.text, mood: MOOD_BY_ID[moodId].label, moodBias: 2 }] : []),
    ...(casualLine ? [{ text: casualLine.text, mood: casualLine.mood, desire: casualLine.desire, track: casualLine.track, moodBias: 2 }] : []),
  ];
  if (!candidates.length) return { text: pick(BASE_LINES.generic) };
  const recent = recentReplies.map((text) => text.toLowerCase());
  const freshCandidates = candidates.filter((candidate) => !recent.some((reply) => reply.includes(candidate.text.toLowerCase())));
  const selectableCandidates = freshCandidates.length ? freshCandidates : candidates;

  const trackValues: Record<Track, number> = {
    IRRITATION: tracks.irr,
    EGO: tracks.eg,
    FEAR: tracks.fr,
    GREED: tracks.gr,
  };
  const desireValues = desires as Record<string, number>;
  const weighted = selectableCandidates.map((candidate) => {
    const trackWeight = candidate.track ? trackValues[candidate.track] * 0.15 : 0;
    const desireWeight = candidate.desire && candidate.desire !== "NONE"
      ? (desireValues[candidate.desire.toLowerCase()] ?? 0) * 0.004
      : 0;
    return { candidate, weight: (candidate.moodBias ?? 1) * (1 + trackWeight + desireWeight) };
  });
  const total = weighted.reduce((sum, item) => sum + item.weight, 0);
  let roll = Math.random() * total;
  let baseline = weighted[weighted.length - 1].candidate;
  for (const item of weighted) {
    roll -= item.weight;
    if (roll < 0) {
      baseline = item.candidate;
      break;
    }
  }
  // An inferred topic changes only the words, not the desire/track roll for this exchange.
  if (trigger === "generic" && topicHint) {
    const options = dialogueLineOptions(topicHint, recentReplies);
    return { ...baseline, text: preferredText && options.includes(preferredText) ? preferredText : pick(options) };
  }
  const preferred = preferredText && selectableCandidates.find((candidate) => candidate.text === preferredText);
  return preferred
    ? { ...baseline, text: preferred.text, mood: preferred.mood ?? baseline.mood }
    : baseline;
}

export const BOREDOM_DESIRES = [
  { type: "going_somewhere", text: "I'm bored! Let's go somewhere! The Hot Springs! The Shopping District! Somewhere interesting! A goddess cannot stay in one place!", location: "hotsprings" },
  { type: "doing_something", text: "I want to DO something! Read the quest board! Browse pretty things! Polish my stones! Perform a blessing! Something!" },
  { type: "want_something", text: "I want something shiny! A smooth river stone! A Blue Sparkle Stone! Pretty glass beads! A goddess deserves shiny things!" },
  { type: "rest", text: "Uuuu... I need rest... Home... Mansion... Couch... A goddess needs to recharge her divine batteries..." },
];

export const ARRIVAL_LINES: Record<string, string> = {
  tavern: "We're in the Tavern! Smell that? Information! And bubbly! The Quest Board is right there! A goddess could read it! ...Or you could read it and tell me!",
  guild: "The Guild! So many adventurers! They all see a goddess when I walk in! Praise me! ...Quietly. I'm being graceful.",
  mansion: "Home... finally. No noise. Just me and my couch and my stones. A goddess can simply exist here without performing...",
  plaza: "The Central Plaza! The fountain is beautiful! Almost as beautiful as me! Everyone gathers here! Perfect for a goddess to be seen!",
  shopping: "The Shopping District! So many pretty things! Shiny stones! Glass beads! A goddess must browse! Window shopping is divine!",
  hotsprings: "Hot Springs! Warm, relaxing, divinely pure water! This is the life! A goddess should be pampered!",
  axis: "My chapel! My followers! They love me! They worship me! This is where a goddess belongs!",
  cemetery: "The cemetery... I-I'm not scared! A goddess doesn't get scared! ...Let's not stay long. The weak undead get drawn to me...",
  lake: "Riverhead Lake! I purified crocodiles here! Bravely! While being treated like bait! I still remember!",
  alcanretia: "Alcanretia! City of water! Blue flowerpots! Steam! This is MY city! A goddess belongs here!",
};
