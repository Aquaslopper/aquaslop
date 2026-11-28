import { useEffect, useRef, useState } from "react";
import {
  Droplets, Coins, Wine, MapPin, Palette, Heart,
  Brain, RefreshCw, Send, ChevronDown, ChevronUp,
  ScrollText, MessageCircle, Eye, Flame, WandSparkles
} from "lucide-react";
import { LOCATIONS, LOCATION_ROUTES, QUEST_BOARD_POSTINGS, SHOPS, ASCII_ARTS, NPC_LINES, MONSTERS, TACTICALS, PRE_SESSION, type QuestPosting } from "./engine/data";
import { weightedAquaRoll, userRoll, pick, intoxicationLevel, applyIntoxication, interpretChatInput, selectDialogueLine, dialogueLineOptions, INITIAL_DESIRES, advanceDesires, dominantDesire, planAutonomy, parseDrinkOffer, parseErisGift, ARRIVAL_LINES, type AutonomyPlan, type Trigger, type WantItem } from "./engine/logic";
import type { ChatTopic } from "./engine/chatIntent";
import { requestTinyAiLineChoice } from "./engine/tinyAiLineSelector";

type Msg =
  | { id: number; kind: "user"; text: string; topics: Trigger[] }
  | { id: number; kind: "aqua"; text: string; mood?: string; suggestedLocation?: string; autonomyPlan?: AutonomyPlan }
  | { id: number; kind: "wallet"; title: string; lines: string[]; aqua: number; user: number }
  | { id: number; kind: "shop"; shopId: string }
  | { id: number; kind: "activity"; category: AutonomyPlan["category"]; title: string; details: string[] }
  | { id: number; kind: "want"; want: WantItem; fulfilled?: boolean }
  | { id: number; kind: "dice"; bet: number; round: number; aquaRoll: number; userRoll: number; winner: "aqua" | "user" | "tie"; aquaScore: number; userScore: number; final?: boolean; history: { a: number; u: number }[] }
  | { id: number; kind: "npc"; name: string; text: string; mood: string }
  | { id: number; kind: "battle"; monster: string; desc: string; round: number; max: number; aquaHp: string; userHp: string; commands: string[]; resolved?: boolean; outcome?: "victory" | "fled" | "defeat"; loot?: string; eris?: number }
  | { id: number; kind: "painting"; title: string; art: string }
  | { id: number; kind: "location"; name: string; desc: string; icon: string }
  | { id: number; kind: "presession"; aquaWallet: number };

type ConversationMemoryEntry = {
  id: number;
  kind: "exchange" | "event";
  summary: string;
  replies: string[];
  location: string;
  mood: string;
  topics: string[];
};

let idCounter = 1;
const nid = () => idCounter++;

const DICE_FACE = ["", "⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];

function sampleAuthoredLines(lines: string[], limit: number, seed: string): string[] {
  if (lines.length <= limit) return lines;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  const start = (hash >>> 0) % lines.length;
  return Array.from({ length: limit }, (_, offset) => lines[(start + offset) % lines.length]);
}

function readSessionValue<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const stored = window.sessionStorage.getItem(key);
    return stored ? JSON.parse(stored) as T : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [typing, setTyping] = useState(false);
  const [tinyAiEnabled, setTinyAiEnabled] = useState(() => readSessionValue("aqua-tinyai-enabled", true));
  const [aquaWallet, setAquaWallet] = useState(() => (Math.floor(Math.random() * 7) + 2) * 100);
  const [userWallet, setUserWallet] = useState(1000);
  const [drinks, setDrinks] = useState(5);
  const [hasDrink, setHasDrink] = useState(true);
  const [inventory, setInventory] = useState<string[]>([]);
  const [exchanges, setExchanges] = useState(0);
  const [sinceDrink, setSinceDrink] = useState(0);
  const [locationId, setLocationId] = useState(() => {
    const saved = readSessionValue<string>("aqua-location-id", "plaza");
    return LOCATIONS.some((location) => location.id === saved) ? saved : "plaza";
  });
  const [mood, setMood] = useState("Cheerful (Bored)");
  const [moodTurns, setMoodTurns] = useState(0);
  const [irritation, setIrritation] = useState(0);
  const [ego, setEgo] = useState(0);
  const [fear, setFear] = useState(0);
  const [greed, setGreed] = useState(0);
  const [desires, setDesires] = useState(INITIAL_DESIRES);
  const [activeQuest, setActiveQuest] = useState<QuestPosting | null>(() => {
    const saved = readSessionValue<{ id?: string } | null>("aqua-active-quest", null);
    return QUEST_BOARD_POSTINGS.find((quest) => quest.id === saved?.id) ?? null;
  });
  const [conversationCache, setConversationCache] = useState<ConversationMemoryEntry[]>(() => {
    const saved = readSessionValue<unknown>("aqua-conversation-cache", []);
    return Array.isArray(saved) ? (saved.slice(-6) as ConversationMemoryEntry[]) : [];
  });
  const [dice, setDice] = useState<null | { bet: number; round: number; aScore: number; uScore: number; history: { a: number; u: number }[] }>(null);
  const [diceCooldown, setDiceCooldown] = useState(0);
  const [losingStreak, setLosingStreak] = useState(0);
  const [battle, setBattle] = useState<null | { monster: typeof MONSTERS[0]; round: number; max: number; monsterHp: number; aquaHp: number; userHp: number }>(null);
  const [battleCooldown, setBattleCooldown] = useState(0);
  const [npcCooldown, setNpcCooldown] = useState(0);
  const [nextBoredomAt, setNextBoredomAt] = useState(() => 5 + Math.floor(Math.random() * 4));
  const [showPresession, setShowPresession] = useState(true);
  const [showEngine, setShowEngine] = useState(true);
  const [showQuestBoard, setShowQuestBoard] = useState(false);
  const [showMemory, setShowMemory] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingBattleRef = useRef(0);
  const pendingNpcRef = useRef(0);
  const locationRef = useRef(locationId);
  const autoTravelTokenRef = useRef(0);
  const replyEpochRef = useRef(0);
  const fulfilledWantsRef = useRef(new Set<number>());
  const timersRef = useRef<number[]>([]);
  const scheduleTimeout = (callback: () => void, delay: number) => {
    let timer = 0;
    timer = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((active) => active !== timer);
      callback();
    }, delay);
    timersRef.current.push(timer);
    return timer;
  };
  const location = LOCATIONS.find((l) => l.id === locationId) || LOCATIONS[0];
  const intoxication = intoxicationLevel(drinks);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, typing]);

  useEffect(() => {
    setShowQuestBoard(locationId === "guild" || locationId === "tavern");
  }, [locationId]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem("aqua-conversation-cache", JSON.stringify(conversationCache.slice(-6)));
      window.sessionStorage.setItem("aqua-active-quest", JSON.stringify(activeQuest));
      window.sessionStorage.setItem("aqua-location-id", JSON.stringify(locationId));
    } catch {
      // The simulation continues normally if browser storage is unavailable.
    }
  }, [conversationCache, activeQuest, locationId]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem("aqua-tinyai-enabled", JSON.stringify(tinyAiEnabled));
    } catch {
      // The wording layer remains optional if browser storage is unavailable.
    }
  }, [tinyAiEnabled]);

  useEffect(() => {
    // Restore a small in-character callback from the local session cache on reload.
    const initialWallet = aquaWallet;
    const lastMemory = conversationCache[conversationCache.length - 1];
    const openingText = activeQuest
      ? `You're back! I remember our quest: ${activeQuest.title}. We still need to go to ${activeQuest.destinationName} and finish it! A goddess doesn't forget important business!`
      : lastMemory
        ? `There you are! I remember we were talking about: ${lastMemory.summary}. We can pick up where we left off! A goddess has an excellent memory when she wants to!`
        : "Look at this fountain! It's almost as beautiful as me — almost! The water sparkles, the plaza is full of mortals, and a goddess is bored! Oh? A new face? Hmph! I am Aqua, the great Goddess of Water, blessed deity of water! I'm thinking of going to the Tavern to gather information... or the Hot Springs to relax! Which one, mortal?";
    const init: Msg[] = [
      { id: nid(), kind: "presession", aquaWallet: initialWallet },
      { id: nid(), kind: "location", name: location.name, desc: location.desc, icon: location.icon },
      {
        id: nid(), kind: "aqua", mood: activeQuest ? "Focused" : "Cheerful (Bored)", text: openingText,
      },
    ];
    setMessages(init);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const add = (m: Msg) => {
    setMessages((current) => [...current, m]);
    if (m.kind === "user") {
      setConversationCache((current) => [...current, { id: m.id, kind: "exchange" as const, summary: m.text.slice(0, 400), replies: [], location: location.name, mood, topics: m.topics }].slice(-6));
    } else if (m.kind === "aqua") {
      setConversationCache((current) => {
        if (!current.length) return current;
        const next = [...current];
        const last = next[next.length - 1];
        next[next.length - 1] = { ...last, replies: [...last.replies, m.text.slice(0, 500)].slice(-3), mood: m.mood ?? last.mood };
        return next;
      });
    }
  };

  function rememberEvent(summary: string) {
    setConversationCache((current) => [...current, { id: nid(), kind: "event" as const, summary, replies: [], location: location.name, mood, topics: ["quest"] }].slice(-6));
  }

  function updateTracks(triggers: Trigger[]) {
    let irr = irritation, eg = ego, fr = fear, gr = greed;
    let newMood = mood;
    const negative = triggers.some((t) => ["useless", "insult", "undead", "axis_insult", "ignored"].includes(t));
    const positive = triggers.some((t) => ["praise", "flirt", "alcohol_offer", "axis_praise"].includes(t));

    if (triggers.includes("useless")) { irr = Math.min(4, irr + 2); newMood = "Crying / Indignant"; }
    else if (triggers.includes("insult")) { irr = Math.min(4, irr + 1); newMood = "Huffy"; }
    else if (triggers.includes("ignored")) { irr = Math.min(4, irr + 1); newMood = "Indignant / Attention-Seeking"; }
    if (triggers.includes("praise") || triggers.includes("flirt")) {
      eg = Math.min(3, eg + 1); irr = Math.max(0, irr - 1);
      newMood = eg >= 3 ? "Full Goddess Mode" : eg === 2 ? "Boastful" : "Smug";
    }
    if (triggers.includes("undead")) {
      fr = Math.min(3, fr + 1);
      newMood = fr >= 3 ? "Full Meltdown" : fr === 2 ? "Panicking" : "Nervous";
      if (fear < 3 && fr === 3) {
        setDrinks((count) => Math.max(0, count - 20));
        setHasDrink(false);
        setSinceDrink(0);
      }
    }
    if (triggers.includes("money") || triggers.includes("shop")) gr = Math.min(3, gr + 1);
    if (triggers.includes("alcohol_offer")) { newMood = "Overjoyed"; irr = 0; eg = Math.min(3, eg + 1); }
    if (triggers.includes("axis_insult")) { newMood = "Genuinely Hurt"; irr = Math.min(4, irr + 1); }
    if (triggers.includes("eris")) newMood = "Jealous / Petty";
    if (triggers.includes("rest")) newMood = "Tired / Longing for Home";

    // Each track cools off only when its own triggers stop; moods linger briefly between turns.
    if (!triggers.some((t) => ["useless", "insult", "axis_insult", "ignored"].includes(t))) irr = Math.max(0, irr - 1);
    if (!triggers.includes("undead")) fr = Math.max(0, fr - 1);
    if (!triggers.some((t) => ["praise", "flirt"].includes(t))) eg = Math.max(0, eg - 1);
    if (!triggers.some((t) => ["money", "shop"].includes(t))) gr = Math.max(0, gr - 1);

    const moodReinforced = negative || positive || triggers.includes("eris") || triggers.includes("rest");
    if (moodReinforced) setMoodTurns(negative ? 3 : 2);
    else if (moodTurns > 1) setMoodTurns(moodTurns - 1);
    else { newMood = "Cheerful (Bored)"; setMoodTurns(0); }

    const nextDesires = advanceDesires(desires, triggers, locationId, hasDrink);
    setIrritation(irr); setEgo(eg); setFear(fr); setGreed(gr); setMood(newMood);
    setDesires(nextDesires);
    return { irr, eg, fr, gr, newMood, desires: nextDesires };
  }

  function primaryTriggerFor(triggers: string[]): string {
    let primary = triggers[0] || "generic";
    // Priority overrides are authored game logic, not model decisions.
    if (triggers.includes("useless")) primary = "useless";
    else if (triggers.includes("alcohol_offer")) primary = "alcohol_offer";
    else if (triggers.includes("axis_insult")) primary = "axis_insult";
    else if (triggers.includes("ignored")) primary = "ignored";
    else if (triggers.includes("undead")) primary = "undead";
    else if (triggers.includes("pervert")) primary = "pervert";
    else if (triggers.includes("eris")) primary = "eris";
    else if (triggers.includes("praise")) primary = "praise";
    else if (triggers.includes("paint")) primary = "paint";
    else if (triggers.includes("dice") || triggers.includes("challenge")) primary = "dice";
    else if (triggers.includes("shop")) primary = "shop";
    else if (triggers.includes("debt")) primary = "debt";
    else if (triggers.includes("quest")) primary = "quest";
    else if (triggers.includes("rest")) primary = "rest";
    else if (triggers.includes("food")) primary = "food";
    else if (triggers.includes("advice")) primary = "advice";
    else if (triggers.includes("flirt")) primary = "flirt";
    else if (triggers.includes("money")) primary = "money";
    else if (triggers.includes("alcohol_ask")) primary = "alcohol_ask";
    else if (triggers.includes("insult")) primary = "insult";
    else if (triggers.includes("axis_praise")) primary = "axis_praise";
    else if (triggers.includes("greeting")) primary = "greeting";
    return primary;
  }

  function aquaLineFor(
    triggers: Trigger[], tracks: ReturnType<typeof updateTracks>,
    { preferredText, topicHint }: { preferredText?: string; topicHint?: ChatTopic } = {},
  ): { text: string; mood?: string } {
    const primary = primaryTriggerFor(triggers);
    const recentReplies = conversationCache.flatMap((entry) => entry.replies).slice(-12);
    const selectedLine = selectDialogueLine(primary, tracks, desires, tracks.newMood, recentReplies, preferredText, topicHint);
    if (selectedLine.desire && selectedLine.desire !== "NONE") {
      const desireKey = selectedLine.desire.toLowerCase() as keyof typeof INITIAL_DESIRES;
      setDesires((current) => ({ ...current, [desireKey]: Math.min(100, current[desireKey] + 3) }));
    }
    let base = selectedLine.text;
    // escalation flavor
    if (tracks.irr >= 3 && primary !== "useless") base = "UWAAAAAAH! Everyone is so MEAN! " + base;
    else if (tracks.irr === 2) base = "How DARE you?! " + base;
    else if (tracks.irr === 1 && Math.random() < 0.4) base = "Hmph! Whatever. " + base;
    if (tracks.eg >= 3) base += " Bow down! Worship a goddess! Join the Axis Order!";
    else if (tracks.eg === 2) base += " Praise me more! A goddess demands it!";
    if (tracks.fr >= 2) base = "AAAAAA!! " + base + " I WANNA GO HOOOOOME!";
    // mood bleed: if previously crying and subject changed
    if (mood.includes("Crying") && !triggers.includes("useless") && Math.random() < 0.3) {
      base = "Sniff sniff... " + base;
    }
    // intoxication
    base = applyIntoxication(base, drinks);
    // ensure max 8 sentences - our lines are short, trim if needed
    const sentences = base.split(/(?<=[.!?])\s+/);
    if (sentences.length > 8) base = sentences.slice(0, 8).join(" ");
    return { text: base, mood: selectedLine.mood };
  }

  function handleDiceRoll(currentDice: NonNullable<typeof dice>) {
    const aRoll = weightedAquaRoll();
    const uRoll = userRoll();
    let winner: "aqua" | "user" | "tie" = "tie";
    let aScore = currentDice.aScore, uScore = currentDice.uScore;
    if (aRoll > uRoll) { winner = "aqua"; aScore++; }
    else if (uRoll > aRoll) { winner = "user"; uScore++; }
    const history = [...currentDice.history, { a: aRoll, u: uRoll }];
    const isFinal = aScore >= 2 || uScore >= 2;
    const nextDice = isFinal ? null : { ...currentDice, aScore, uScore, history, round: currentDice.round + (winner === "tie" ? 0 : 1) };
    setDice(nextDice);
    // pre-roll + result + reaction in one aqua turn, but we already added user msg; now add dice card + aqua reaction
    add({ id: nid(), kind: "dice", bet: currentDice.bet, round: currentDice.round, aquaRoll: aRoll, userRoll: uRoll, winner, aquaScore: aScore, userScore: uScore, final: isFinal, history });
    let reaction = "";
    if (winner === "tie") reaction = "A TIE?! The dice themselves cannot decide against a goddess! Again! Roll again, mortal!";
    else if (winner === "aqua") reaction = aRoll === 6 ? "SIX! SIIIIIIX! THE HEAVENS THEMSELVES GUIDE MY HAND! A-HA-HA-HA! BEHOLD! Divine power flows through these dice! Tremble!" : "A-HA-HA-HA! BEHOLD! Divine power flows through these dice! Tremble, mortal! A goddess always wins!";
    else {
      if (aRoll === 1) reaction = "UWAAAAAAH! NOT AGAIN! One?! ONE?! This die is rigged! Let me use a different one!";
      else if (aRoll === 2) reaction = "Th-this die is rigged! Let me use a different one! Two is a sacred number! It should count as double!";
      else if (aRoll === 3) reaction = "Three is sacred! It should count as double! Why does this always happen to meeeee!";
      else if (aRoll === 4) reaction = "FOUR! Ha— wait... NO. NO NO NO. How did you beat a four?! THAT'S NOT FAIR!";
      else reaction = "F-FIVE! That's... how did you... THAT'S NOT FAIR! Uwaaaaaah!";
    }
    if (isFinal) {
      const aquaWon = aScore >= 2;
      const oldA = aquaWallet, oldU = userWallet;
      let newA = oldA, newU = oldU;
      if (aquaWon) { newA = oldA + currentDice.bet; newU = oldU - currentDice.bet; setLosingStreak(0); }
      else { newA = oldA - currentDice.bet; newU = oldU + currentDice.bet; setLosingStreak((s) => s + 1); }
      setAquaWallet(newA); setUserWallet(newU);
      setDiceCooldown(4);
      scheduleTimeout(() => {
        add({ id: nid(), kind: "aqua", text: reaction, mood: aquaWon ? "Boastful" : "Tantrum" });
        add({ id: nid(), kind: "wallet", title: aquaWon ? "🪙 WALLET UPDATE — AQUA WINS!" : "🪙 WALLET UPDATE — AQUA LOSES", lines: [`Bet: ${currentDice.bet} Eris`, `Aqua: ${oldA} → ${newA} Eris`, `You: ${oldU} → ${newU} Eris`], aqua: newA, user: newU });
        scheduleTimeout(() => {
          const post = aquaWon
            ? "A-HA-HA! I WON! I am the Goddess of Dice! Pay up, mortal! Pay up! I will spend this on top-shelf bubbly immediately! A goddess celebrates victory properly!"
            : losingStreak >= 2
              ? "Why... why does this keep happening? I'm a GODDESS... uuuu... Best of 5! We said best of 5! You cheated! I saw you switch the dice! ...D-double or nothing? Come on! One more game! Please?"
              : "UWAAAAAAH! Why does this always happen to meeeee! Best of 5! We said best of 5! ...Whatever! A goddess doesn't care about mortal money! ...Can you lend me 500 Eris?";
          add({ id: nid(), kind: "aqua", text: post, mood: aquaWon ? "Full Goddess Mode" : "Crying" });
        }, 400);
      }, 350);
    } else {
      scheduleTimeout(() => add({ id: nid(), kind: "aqua", text: reaction, mood: winner === "aqua" ? "Smug" : "Indignant" }), 350);
    }
  }

  function startDice(requestedBet = 300) {
    if (dice) {
      add({ id: nid(), kind: "aqua", text: "One game at a time! Finish this round first, mortal! Say 'roll' to continue.", mood: "Huffy" });
      return;
    }
    if (losingStreak >= 4) {
      add({ id: nid(), kind: "aqua", text: "Dice are a mortal game beneath a goddess anyway! I never liked them! I was just humoring you! Hmph!", mood: "Huffy" });
      return;
    }
    const availableBet = Math.min(userWallet, aquaWallet);
    if (availableBet <= 0) {
      add({ id: nid(), kind: "aqua", text: "A dice duel? With empty wallets? Even a goddess can't gamble imaginary Eris! We need to earn some first!", mood: "Disappointed" });
      return;
    }
    const bet = Math.min(Math.max(1, Math.floor(requestedBet)), availableBet);
    if (bet < requestedBet) {
      add({ id: nid(), kind: "aqua", text: `I suppose ${requestedBet} Eris is a little much... We'll wager ${bet} Eris instead! A goddess is generous!`, mood: "Scheming" });
    }
    const d = { bet, round: 1, aScore: 0, uScore: 0, history: [] as { a: number; u: number }[] };
    setDice(d);
    add({ id: nid(), kind: "aqua", text: `🎲 DICE DUEL! 🎲 Aqua vs You — Bet: ${bet} Eris — Best of 3 — ROLL! A goddess never backs down! Watch me crush you, mortal!`, mood: "Boastful" });
    scheduleTimeout(() => handleDiceRoll(d), 600);
  }

  function handleBattleChoice(choice: number) {
    if (!battle) return;

    if (choice === 3) {
      setBattle(null);
      setBattleCooldown(2);
      add({ id: nid(), kind: "battle", monster: battle.monster.name, desc: "You retreat to safety. The monster remains undefeated.", round: battle.round, max: battle.max, aquaHp: `${battle.aquaHp}/3`, userHp: `${battle.userHp}/3`, commands: [], resolved: true, outcome: "fled", loot: "", eris: 0 });
      add({ id: nid(), kind: "aqua", text: "A tactical retreat! Exactly what I planned! We are safe, and nobody needs to mention how quickly we ran away...", mood: "Relieved" });
      return;
    }

    const nextRound = battle.round + 1;
    const purifiable = /skeleton|slime|undead|cabbage/i.test(battle.monster.name);
    const damage = choice === 2 ? (purifiable ? 2 : 1) : (Math.random() < 0.35 ? 2 : 1);
    const monsterHp = Math.max(0, battle.monsterHp - damage);
    const incomingDamage = monsterHp > 0 && !(choice === 2 && purifiable) ? 1 : 0;
    const userHp = Math.max(0, battle.userHp - incomingDamage);
    const aquaHp = Math.max(0, battle.aquaHp - (incomingDamage && Math.random() < 0.2 ? 1 : 0));
    const defeated = monsterHp === 0;
    const partyDown = userHp === 0 || aquaHp === 0;
    const ranOff = !defeated && !partyDown && battle.round >= battle.max;

    if (defeated || partyDown || ranOff) {
      const outcome = defeated ? "victory" : partyDown ? "defeat" : "fled";
      const loot = defeated ? battle.monster.loot : "";
      const eris = defeated ? battle.monster.eris : 0;
      const oldUserWallet = userWallet;
      const newUserWallet = oldUserWallet + eris;
      if (eris > 0) setUserWallet(newUserWallet);
      if (loot) setInventory((items) => [...items, loot]);
      setBattle(null);
      setBattleCooldown(3);
      add({ id: nid(), kind: "battle", monster: battle.monster.name, desc: defeated ? "The monster collapses in a heap!" : partyDown ? "The party is overwhelmed and forced to retreat." : "The monster escapes before you can finish it.", round: nextRound, max: battle.max, aquaHp: `${aquaHp}/3`, userHp: `${userHp}/3`, commands: [], resolved: true, outcome, loot, eris });
      if (defeated) {
        scheduleTimeout(() => {
          add({ id: nid(), kind: "aqua", text: `We did it! I mean — I did it! A goddess purified it! Praise me! We found ${loot} and ${eris} Eris!`, mood: "Victory Gloating" });
          add({ id: nid(), kind: "wallet", title: "💰 QUEST REWARD", lines: [`${loot} found`, `Reward: +${eris} Eris (for You)`, `You: ${oldUserWallet} → ${newUserWallet} Eris`], aqua: aquaWallet, user: newUserWallet });
        }, 350);
      } else {
        add({ id: nid(), kind: "aqua", text: partyDown ? "Uuuu... that was too much! We need to get back to town and recover..." : "It got away! We can try again later. And nobody saw me retreat, right?", mood: partyDown ? "Exhausted" : "Relieved" });
      }
      return;
    }

    const nextBattle = { ...battle, round: nextRound, monsterHp, aquaHp, userHp };
    setBattle(nextBattle);
    const commands = TACTICALS[(nextRound - 1) % TACTICALS.length];
    const actionText = choice === 1
      ? `Your attack lands for ${damage} damage!`
      : `Aqua's purification deals ${damage} damage${purifiable ? " — the monster is especially vulnerable!" : "!"}`;
    const enemyText = incomingDamage ? " The monster counterattacks and wounds you." : " Aqua's magic keeps it at bay!";
    add({ id: nid(), kind: "battle", monster: battle.monster.name, desc: `${actionText}${enemyText}`, round: nextRound, max: battle.max, aquaHp: `${aquaHp}/3`, userHp: `${userHp}/3`, commands });
    scheduleTimeout(() => add({ id: nid(), kind: "aqua", text: purifiable ? "Keep it still! My purification is working! Don't let it reach me!" : "Keep going! Protect me while I charge another spell! Choose our next move!", mood: "Panicking" }), 350);
  }

  function findRoute(from: string, to: string): string[] {
    const queue: { id: string; path: string[] }[] = [{ id: from, path: [] }];
    const visited = new Set([from]);
    while (queue.length) {
      const current = queue.shift()!;
      if (current.id === to) return current.path;
      for (const next of LOCATION_ROUTES[current.id] ?? []) {
        if (visited.has(next)) continue;
        visited.add(next);
        queue.push({ id: next, path: [...current.path, next] });
      }
    }
    return [];
  }

  function walkRoute(route: string[], step: number, travelToken: number, onComplete?: () => void) {
    if (travelToken !== autoTravelTokenRef.current) return;
    const nextId = route[step];
    const next = LOCATIONS.find((loc) => loc.id === nextId);
    if (!next) return;

    // Aqua narrates the next leg from what she sees, then arrives and describes the new scene.
    const heading = next.direction.toLowerCase();
    const scenery = next.desc.charAt(0).toLowerCase() + next.desc.slice(1);
    add({ id: nid(), kind: "aqua", text: `The way to ${next.name} is ${heading}. I can see ${scenery} Let's go, mortal!`, mood: "On the move" });
    scheduleTimeout(() => {
      if (travelToken !== autoTravelTokenRef.current) return;
      locationRef.current = next.id;
      setLocationId(next.id);
      pendingNpcRef.current = 0;
      pendingBattleRef.current = 0;
      add({ id: nid(), kind: "location", name: next.name, desc: next.desc, icon: next.icon });
      const arrival = ARRIVAL_LINES[next.id] || next.aquaLine;
      // Once a step has physically arrived, narrate the place before starting another leg.
      add({ id: nid(), kind: "aqua", text: arrival, mood: "Arrived" });
      if (step + 1 < route.length) scheduleTimeout(() => walkRoute(route, step + 1, travelToken, onComplete), 900);
      else if (onComplete) scheduleTimeout(() => {
        if (travelToken === autoTravelTokenRef.current) onComplete();
      }, 350);
    }, 650);
  }

  function moveTo(locId: string, onComplete?: () => void) {
    if (locId === locationRef.current) return;
    if (battle) {
      add({ id: nid(), kind: "aqua", text: "We're in the middle of a fight! Pick a tactic or flee first! I am not leaving until you choose!", mood: "Panicking" });
      return;
    }
    if (dice) {
      add({ id: nid(), kind: "aqua", text: "We're still in a dice duel! Finish the game before wandering off! A goddess has standards!", mood: "Huffy" });
      return;
    }
    const destination = LOCATIONS.find((loc) => loc.id === locId);
    if (!destination) return;
    const route = findRoute(locationRef.current, locId);
    if (!route.length) {
      add({ id: nid(), kind: "aqua", text: `I can't find a safe route to ${destination.name}! Let's choose somewhere connected to the road!`, mood: "Confused" });
      return;
    }

    autoTravelTokenRef.current += 1;
    const travelToken = autoTravelTokenRef.current;
    pendingNpcRef.current = 0;
    pendingBattleRef.current = 0;
    walkRoute(route, 0, travelToken, onComplete);
  }

  function startAutonomy(plan: AutonomyPlan) {
    if (plan.destination && plan.destination !== locationRef.current) {
      moveTo(plan.destination, () => performAutonomyAction(plan));
    } else {
      performAutonomyAction(plan);
    }
  }

  function buyItem(shopId: string, itemName: string, price: number) {
    const listedItem = SHOPS[shopId]?.items.find((item) => item.name === itemName && item.price === price);
    if (!listedItem || !location.shop || location.shop !== shopId) return;
    if (userWallet < price) {
      add({ id: nid(), kind: "aqua", text: `You only have ${userWallet} Eris, and ${itemName} costs ${price}! A goddess is disappointed...`, mood: "Disappointed" });
      return;
    }

    const oldUserWallet = userWallet;
    const newUserWallet = oldUserWallet - price;
    const offer = parseDrinkOffer(`I'll buy you ${itemName}`);
    const isFood = /(meal|feast|snack|food)/i.test(itemName);
    setUserWallet(newUserWallet);
    if (!offer && !isFood) setInventory((items) => [...items, itemName]);
    if (offer) {
      setDrinks((count) => count + offer.drinks);
      setHasDrink(true);
      setSinceDrink(0);
    }
    if (/(meal|feast|snack|food)/i.test(itemName)) {
      setDesires((current) => ({ ...current, hunger: Math.max(0, current.hunger - 35) }));
    }
    if (/(stone|bead|hairpin|manatite|ring)/i.test(itemName)) {
      setDesires((current) => ({ ...current, material: Math.max(0, current.material - 35) }));
    }

    const reactions: Record<string, string> = {
      "Cheap Beer": "I GUESS this will do... a goddess deserves better though. Hmph!",
      "Decent Wine": "Hmph! At least you understand how to treat a goddess. Not bad! I accept!",
      "Premium Wine": "You... you understand me! Finally! Someone who APPRECIATES divinity! You are my dear friend!",
      "Top-Shelf Bubbly": "I-I take back every bad thing I ever thought about you... you beautiful mortal... A goddess offers you her blessing!",
    };
    add({ id: nid(), kind: "aqua", text: reactions[itemName] || `Ooh! ${itemName}! A goddess loves it! You have excellent taste! Now buy me more!`, mood: offer ? "Overjoyed" : "Smug" });
    scheduleTimeout(() => add({ id: nid(), kind: "wallet", title: "💰 PURCHASE", lines: [`${itemName}  -${price}`, `(for Aqua)`, `You: ${oldUserWallet} → ${newUserWallet} Eris`], aqua: aquaWallet, user: newUserWallet }), 350);
  }

  function fulfillWant(want: WantItem, payer: "aqua" | "user", messageId?: number) {
    if (messageId !== undefined && fulfilledWantsRef.current.has(messageId)) return;
    const currentLocation = LOCATIONS.find((loc) => loc.id === locationRef.current);
    const available = currentLocation?.shop ? SHOPS[currentLocation.shop]?.items.find((item) => item.name === want.name && item.price === want.price) : undefined;
    if (!available) {
      add({ id: nid(), kind: "aqua", text: `They don't sell ${want.name} here! I'll have to find the right shop before I can get it.`, mood: "Frustrated" });
      return;
    }
    const balance = payer === "aqua" ? aquaWallet : userWallet;
    if (balance < want.price) {
      add({ id: nid(), kind: "aqua", text: payer === "aqua" ? `I don't have ${want.price} Eris for ${want.name}... A goddess is temporarily experiencing a liquidity crisis.` : `You don't have enough Eris for ${want.name}! It's ${want.price} Eris. Hmph!`, mood: "Disappointed" });
      return;
    }

    if (messageId !== undefined) fulfilledWantsRef.current.add(messageId);
    const newBalance = balance - want.price;
    if (payer === "aqua") setAquaWallet(newBalance);
    else setUserWallet(newBalance);

    if (want.kind === "drink") {
      setDrinks((count) => count + (want.drinks ?? 1));
      setHasDrink(true);
      setSinceDrink(0);
      setDesires((current) => ({ ...current, alcohol: Math.max(0, current.alcohol - 45) }));
    } else if (want.kind === "food") {
      setDesires((current) => ({ ...current, hunger: Math.max(0, current.hunger - 45) }));
    } else {
      setInventory((items) => [...items, want.name]);
      setDesires((current) => ({ ...current, material: Math.max(0, current.material - 40) }));
    }

    setMessages((current) => current.map((message) => message.kind === "want" && message.id === messageId ? { ...message, fulfilled: true } : message));
    const reaction = want.kind === "drink"
      ? `Premium wine! Now this is a divine decision! Ahhh, finally, a goddess is being treated properly!`
      : want.kind === "food"
        ? `A tavern meal! I knew someone would recognize that a goddess needs proper nourishment!`
        : `A smooth river stone! Look at it! It's perfect! I have excellent taste, obviously!`;
    add({ id: nid(), kind: "aqua", text: reaction, mood: want.kind === "drink" ? "Overjoyed" : "Pleased" });
    scheduleTimeout(() => add({ id: nid(), kind: "wallet", title: `💰 ${payer === "aqua" ? "AQUA BOUGHT IT" : "WANT FULFILLED"}`, lines: [`${want.name}  -${want.price} Eris`, `${payer === "aqua" ? "Aqua" : "You"}: ${balance} → ${newBalance} Eris`], aqua: payer === "aqua" ? newBalance : aquaWallet, user: payer === "user" ? newBalance : userWallet }), 350);
  }

  function performPainting() {
    if (irritation >= 3 || drinks >= 31) {
      add({ id: nid(), kind: "aqua", text: "I-I can't paint right now! I'm too upset! Or too... hic... A goddess needs the right mood! Come back later!", mood: "Tantrum" });
      return;
    }
    const art = pick(ASCII_ARTS);
    add({ id: nid(), kind: "aqua", text: `Watch! A goddess will paint ${art.title}! Behold true talent!`, mood: "Creative" });
    scheduleTimeout(() => {
      add({ id: nid(), kind: "painting", title: art.title, art: art.art });
      scheduleTimeout(() => add({ id: nid(), kind: "aqua", text: "Isn't it beautiful?! A masterpiece! God-tier art! Praise me! Praise my artistic genius! I refuse to sell this — it's priceless!", mood: "Full Goddess Mode" }), 500);
    }, 500);
  }

  function acceptQuest(questId: string) {
    const quest = QUEST_BOARD_POSTINGS.find((posting) => posting.id === questId);
    if (!quest) return;
    if (activeQuest) {
      add({ id: nid(), kind: "aqua", text: `One quest at a time! I'm already working on ${activeQuest.title}. Finish it or abandon it before taking another!`, mood: "Firm" });
      return;
    }
    if (battle || dice) {
      add({ id: nid(), kind: "aqua", text: "Finish the battle or dice duel first! Even a goddess has to fill out the quest form in peace!", mood: "Huffy" });
      return;
    }
    if (locationRef.current !== "guild" && locationRef.current !== "tavern") {
      add({ id: nid(), kind: "aqua", text: "The quest board is at the Guild or Tavern. We should actually go there before accepting a posting!", mood: "Practical" });
      return;
    }

    setActiveQuest(quest);
    setShowQuestBoard(false);
    rememberEvent(`Quest accepted: ${quest.title}`);
    add({ id: nid(), kind: "aqua", text: `${quest.title}? Easy! I'm officially taking it. Let's head to ${quest.destinationName} and do this properly!`, mood: "Adventurous" });
    const showObjective = () => add({ id: nid(), kind: "activity", category: "going_somewhere", title: `Quest Objective — ${quest.title}`, details: [quest.objective, `Destination: ${quest.destinationName}. Complete the objective there to claim ${quest.reward} Eris.`] });
    if (quest.destination === locationRef.current) showObjective();
    else moveTo(quest.destination, showObjective);
  }

  function completeQuest() {
    if (!activeQuest) return;
    if (locationRef.current !== activeQuest.destination) {
      add({ id: nid(), kind: "aqua", text: `We haven't reached ${activeQuest.destinationName} yet! A quest objective won't complete itself from here!`, mood: "Focused" });
      return;
    }
    const quest = activeQuest;
    const newUserWallet = userWallet + quest.reward;
    setUserWallet(newUserWallet);
    setActiveQuest(null);
    rememberEvent(`Quest completed: ${quest.title} (+${quest.reward} Eris)`);
    add({ id: nid(), kind: "aqua", text: `Quest complete! ${quest.title} is done! I was magnificent, naturally. Now collect your ${quest.reward} Eris before the Guild notices how easy that was!`, mood: "Victory Gloating" });
    scheduleTimeout(() => add({ id: nid(), kind: "wallet", title: "📜 QUEST REWARD", lines: [`${quest.title}`, `Reward: +${quest.reward} Eris`, `You: ${userWallet} → ${newUserWallet} Eris`], aqua: aquaWallet, user: newUserWallet }), 350);
  }

  function abandonQuest() {
    if (!activeQuest) return;
    const quest = activeQuest;
    autoTravelTokenRef.current += 1;
    setActiveQuest(null);
    rememberEvent(`Quest abandoned: ${quest.title}`);
    add({ id: nid(), kind: "aqua", text: `Fine! We can drop ${quest.title}. A goddess has many other important things to do!`, mood: "Reluctant" });
  }

  function performAutonomyAction(plan: AutonomyPlan) {
    if (plan.operation === "read_quest_board") {
      setShowQuestBoard(true);
      add({ id: nid(), kind: "aqua", text: "There! The quest board! I'm reading it myself, thank you very much. Let's see... easy jobs, good rewards, and absolutely no toads!", mood: "Curious" });
      add({ id: nid(), kind: "activity", category: plan.category, title: "Quest Board — Axel Adventurers' Guild", details: QUEST_BOARD_POSTINGS.map((quest) => `${quest.title} — ${quest.objective} · ${quest.reward} Eris (${quest.destinationName})`) });
      setDesires((current) => ({ ...current, reading: Math.max(0, current.reading - 35), quest: Math.max(0, current.quest - 20) }));
      return;
    }
    if (plan.operation === "rest") {
      add({ id: nid(), kind: "aqua", text: "The mansion is quiet... No one needs anything from me for a little while. I'm going to rest. And no, that isn't laziness!", mood: "At ease" });
      add({ id: nid(), kind: "activity", category: plan.category, title: "Mansion — Quiet Rest", details: ["Aqua takes a break from crowds and errands.", "Rest and alcohol desires ease while she is at home."] });
      setDesires((current) => ({ ...current, rest: Math.max(0, current.rest - 55), alcohol: Math.max(0, current.alcohol - 25) }));
      setMood("Rested");
      return;
    }
    if (plan.operation === "paint") {
      performPainting();
      return;
    }
    if (plan.operation === "socialize") {
      add({ id: nid(), kind: "aqua", text: "There are people here! Good. A goddess shouldn't have to entertain herself. Someone, come admire me!", mood: "Sociable" });
      if (npcCooldown === 0) {
        const npc = pick(NPC_LINES);
        scheduleTimeout(() => {
          add({ id: nid(), kind: "npc", name: npc.name, text: npc.text, mood: npc.mood });
          setNpcCooldown(3);
        }, 400);
      } else {
        add({ id: nid(), kind: "activity", category: plan.category, title: "A Little Social Time", details: ["Aqua takes in the busy plaza and waits for the crowd to notice her."] });
      }
      setDesires((current) => ({ ...current, social: Math.max(0, current.social - 30) }));
      return;
    }
    if (plan.operation === "quiet_time") {
      add({ id: nid(), kind: "aqua", text: "All right... no errands for a minute. Just tell me something true about yourself. I promise I'll listen. Mostly.", mood: "Softened" });
      add({ id: nid(), kind: "activity", category: plan.category, title: "A Quiet Moment", details: ["Aqua pauses the errands and gives the conversation her attention."] });
      setDesires((current) => ({ ...current, romance: Math.max(0, current.romance - 25) }));
      return;
    }
    if (plan.want) {
      if (aquaWallet >= plan.want.price) fulfillWant(plan.want, "aqua");
      else {
        add({ id: nid(), kind: "aqua", text: `I want a ${plan.want.name}... but my purse is short! This is when a helpful adventurer would step in, you know!`, mood: "Mooching" });
        add({ id: nid(), kind: "want", want: plan.want });
      }
    }
  }

  function processUser(raw: string) {
    const text = raw.trim();
    if (!text) return;
    const replyEpoch = replyEpochRef.current;
    const cancelsAutoTravel = /(?:^|\b)(?:wait|hold on|stay here|don't go|do not go|not yet)(?:\b|$)/i.test(text);
    if (cancelsAutoTravel) autoTravelTokenRef.current += 1;
    const { triggers, topicHint } = interpretChatInput(text);
    const topics = topicHint ? [topicHint] : triggers.filter((topic) => topic !== "generic").slice(0, 3);
    add({ id: nid(), kind: "user", text, topics });
    setTyping(true);
    const newExchanges = exchanges + 1;
    setExchanges(newExchanges);
    // cooldowns tick
    if (diceCooldown > 0) setDiceCooldown((c) => c - 1);
    if (npcCooldown > 0) setNpcCooldown((c) => c - 1);
    if (battleCooldown > 0) setBattleCooldown((c) => c - 1);
    let battleDue = false;
    if (pendingBattleRef.current > 0) {
      pendingBattleRef.current -= 1;
      battleDue = pendingBattleRef.current === 0;
    }
    let npcDue = false;
    if (pendingNpcRef.current > 0) {
      pendingNpcRef.current -= 1;
      npcDue = pendingNpcRef.current === 0;
    }
    // drink transition
    const newSince = sinceDrink + 1;
    setSinceDrink(newSince);
    if (hasDrink && newSince >= 6 && locationId !== "mansion") {
      setHasDrink(false);
      scheduleTimeout(() => add({ id: nid(), kind: "aqua", text: "Uuuu... my glass is empty... A goddess is thirsty... dramatically thirsty... You should fix that, mortal...", mood: "Thirsty" }), 800);
    }
    if (!hasDrink && newSince > 0 && newSince % 5 === 0) setDrinks((count) => Math.max(0, count - 10));

    const tracks = updateTracks(triggers);

    // Allow the player to declare their starting purse on the opening turn.
    const startingMoney = newExchanges === 1 ? text.match(/\b(?:i have|i start with|my (?:wallet|balance) (?:is|has))\s+([\d,]+)\s*(?:eris)?\b/i) : null;
    if (startingMoney) {
      const amount = Number(startingMoney[1].replace(/,/g, ""));
      if (Number.isSafeInteger(amount) && amount >= 0 && amount <= 1_000_000) {
        setUserWallet(amount);
        setTyping(false);
        const reaction = amount < 500
          ? "Oh... you're broke too? Hmph. I mean, I feel a little bad for you. A little."
          : amount < 2000
            ? "A normal adventurer's purse! There's potential here... perhaps you could buy a goddess a drink?"
            : amount < 5000
              ? "Wait, you have that much Eris?! I mean, of course I knew you were successful! We should celebrate!"
              : "Five thousand Eris?! Dear friend, you and I should spend some quality time together! I mean—strategize!"
        add({ id: nid(), kind: "aqua", text: reaction, mood: amount >= 2000 ? "Interested" : "Cheerful" });
        return;
      }
    }

    // battle choice handling
    if (battle && /^[123]$/.test(text.trim())) {
      setTyping(false);
      handleBattleChoice(parseInt(text.trim()));
      return;
    }
    // dice continuation: if dice active and user says roll/continue
    if (dice && /(roll|continue|again|next)/i.test(text)) {
      setTyping(false);
      handleDiceRoll(dice);
      return;
    }
    // location movement detection
    const lower = text.toLowerCase();
    const locMatch = LOCATIONS.find((l) => lower.includes(l.name.toLowerCase()) || lower.includes(l.id) || (l.id === "tavern" && lower.includes("tavern")) || (l.id === "hotsprings" && lower.includes("hot spring")) || (l.id === "mansion" && lower.includes("mansion")) || (l.id === "plaza" && lower.includes("plaza")) || (l.id === "shopping" && lower.includes("shopping")) || (l.id === "guild" && lower.includes("guild")) || (l.id === "axis" && lower.includes("axis")) || (l.id === "cemetery" && lower.includes("cemetery")) || (l.id === "lake" && lower.includes("lake")) || (l.id === "alcanretia" && lower.includes("alcanretia")) || (l.id === "belzerg" && lower.includes("belzerg")));
    if (locMatch && /(go|travel|head|let's go|move|visit|to the)/i.test(text)) {
      setTyping(false);
      moveTo(locMatch.id);
      return;
    }
    // A direct cash gift is a real transfer, with a balance check and receipt.
    const gift = parseErisGift(text);
    if (gift !== null) {
      setTyping(false);
      if (gift > userWallet) {
        add({ id: nid(), kind: "aqua", text: `You don't have ${gift} Eris! A goddess would never ask you to give money you don't actually have... probably.`, mood: "Disappointed" });
        return;
      }
      const oldUserWallet = userWallet;
      const newUserWallet = oldUserWallet - gift;
      const newAquaWallet = aquaWallet + gift;
      setUserWallet(newUserWallet);
      setAquaWallet(newAquaWallet);
      add({ id: nid(), kind: "aqua", text: `For me?! You're generous after all! I'll put this toward something important... like a drink!`, mood: "Overjoyed" });
      scheduleTimeout(() => add({ id: nid(), kind: "wallet", title: "💰 ERIS GIFT", lines: [`Gift to Aqua: +${gift} Eris`, `Aqua: ${aquaWallet} → ${newAquaWallet} Eris`, `You: ${oldUserWallet} → ${newUserWallet} Eris`], aqua: newAquaWallet, user: newUserWallet }), 350);
      return;
    }

    // shop intent
    if (triggers.includes("shop") && location.shop) {
      setTyping(false);
      add({ id: nid(), kind: "shop", shopId: location.shop });
      const response = aquaLineFor(triggers, tracks);
      scheduleTimeout(() => add({ id: nid(), kind: "aqua", text: response.text, mood: response.mood ?? tracks.newMood }), 400);
      return;
    }
    if (triggers.includes("shop") && !location.shop) {
      setTyping(false);
      add({ id: nid(), kind: "aqua", text: "There's no shop here! A goddess needs a shop! Let's go to the Shopping District or Tavern! Pretty things await!", mood: "Restless" });
      return;
    }
    // dice start
    if (triggers.includes("dice") || triggers.includes("challenge")) {
      // extract bet if mentioned
      const betMatch = text.match(/(\d{2,4})/);
      const bet = betMatch ? parseInt(betMatch[1]) : 300;
      setTyping(false);
      startDice(bet);
      return;
    }
    // paint
    if (triggers.includes("paint")) {
      setTyping(false);
      performPainting();
      return;
    }
    // Only an explicit drink offer creates a purchase; keep the catalogue prices consistent.
    if (triggers.includes("alcohol_offer")) {
      const offer = parseDrinkOffer(text);
      if (offer) {
        setTyping(false);
        if (userWallet < offer.price) {
          add({ id: nid(), kind: "aqua", text: `You only have ${userWallet} Eris?! ${offer.name} costs ${offer.price}! A goddess is disappointed... but perhaps you can earn more!`, mood: "Disappointed" });
          return;
        }
        const oldU = userWallet;
        setUserWallet(oldU - offer.price);
        setDrinks((d) => d + offer.drinks);
        setHasDrink(true); setSinceDrink(0);
        const response = aquaLineFor(triggers, tracks);
        add({ id: nid(), kind: "aqua", text: response.text, mood: response.mood ?? "Overjoyed" });
        scheduleTimeout(() => add({ id: nid(), kind: "wallet", title: "💰 PURCHASE — DRINK", lines: [`${offer.name}  -${offer.price}`, `(for Aqua)`, `You: ${oldU} → ${oldU - offer.price} Eris`], aqua: aquaWallet, user: oldU - offer.price }), 400);
        return;
      }
    }
    // On a 5–8 exchange rhythm, bind the strongest desire to one explicit autonomy action.
    let autonomyPlan: AutonomyPlan | undefined;
    if (newExchanges >= nextBoredomAt) {
      if (!cancelsAutoTravel && !battle && !dice) {
        const dominant = dominantDesire(tracks.desires, locationId, hasDrink);
        autonomyPlan = planAutonomy(dominant, locationId);
      }
      setNextBoredomAt(newExchanges + 5 + Math.floor(Math.random() * 4));
    }

    // In crowds, NPC chatter is delayed by one or two exchanges; direct address is immediate.
    const lowerInput = text.toLowerCase();
    const namedNpc = NPC_LINES.find((npc) => lowerInput.includes(npc.name.replace(/\s*\(.*\)/, "").toLowerCase()));
    const directlyAddressesNpc = Boolean(namedNpc) || /\b(merchant|adventurer|tavern keeper|follower|npc)\b/.test(lowerInput);
    if (!directlyAddressesNpc && !npcDue && pendingNpcRef.current === 0 && location.crowded && npcCooldown === 0 && Math.random() < 0.35) {
      pendingNpcRef.current = 1 + Math.floor(Math.random() * 2);
    }

    const shouldBattle = location.outside && battleDue && battleCooldown === 0 && !battle;
    const shouldNpc = directlyAddressesNpc || (npcDue && location.crowded && npcCooldown === 0);
    const selectedNpc = namedNpc || pick(NPC_LINES);
    scheduleTimeout(() => {
      void (async () => {
        const lineTopic = topicHint ?? primaryTriggerFor(triggers);
        const recentReplies = conversationCache.flatMap((entry) => entry.replies).slice(-12);
        const lineOptions = tinyAiEnabled && !autonomyPlan
          ? sampleAuthoredLines(dialogueLineOptions(lineTopic, recentReplies), 4, `${lineTopic}:${text}:${newExchanges}`)
          : [];
        const choice = lineOptions.length > 1
          ? await requestTinyAiLineChoice(text, lineOptions)
          : null;
        if (replyEpoch !== replyEpochRef.current) return;
        const preferredText = choice !== null && choice >= 0 && choice < lineOptions.length
          ? lineOptions[choice]
          : undefined;
        // TinyAI can only rank existing lines for this dialogue topic. The game still
        // owns the trigger, mood, quest, movement, combat, economy, and desire logic.
        const response = autonomyPlan
          ? { text: applyIntoxication(autonomyPlan.text, drinks), mood: `Desire: ${autonomyPlan.desire} · ${autonomyPlan.category}` }
          : aquaLineFor(triggers, tracks, { preferredText, topicHint });
        setTyping(false);
        const planMessageId = nid();
        add({ id: planMessageId, kind: "aqua", text: response.text, mood: response.mood ?? tracks.newMood, autonomyPlan });
        if (autonomyPlan && !shouldBattle) {
          const travelToken = ++autoTravelTokenRef.current;
          scheduleTimeout(() => {
            if (autoTravelTokenRef.current === travelToken) startAutonomy(autonomyPlan!);
          }, 1100);
        }
        if (!shouldBattle && location.outside && !battle && battleCooldown === 0 && pendingBattleRef.current === 0 && /(monster|cabbage|crocodile|undead|skeleton|slime|boar)/i.test(text) && Math.random() < 0.45) {
          pendingBattleRef.current = 1 + Math.floor(Math.random() * 2);
        }
        if (shouldNpc) {
          scheduleTimeout(() => {
            add({ id: nid(), kind: "npc", name: selectedNpc.name, text: selectedNpc.text, mood: selectedNpc.mood });
            if (location.crowded) setNpcCooldown(3);
            pendingNpcRef.current = 0;
          }, 500);
        }
        if (shouldBattle) {
          scheduleTimeout(() => {
            const monster = pick(MONSTERS);
            const max = monster.name.includes("Golem") || monster.name.includes("Crocodile") ? 4 : 3;
            const monsterHp = monster.name.includes("Golem") ? 4 : monster.name.includes("Crocodile") ? 3 : 2;
            setBattle({ monster, round: 1, max, monsterHp, aquaHp: 3, userHp: 3 });
            add({ id: nid(), kind: "battle", monster: monster.name, desc: monster.desc, round: 1, max, aquaHp: "3/3", userHp: "3/3", commands: TACTICALS[0] });
            add({ id: nid(), kind: "aqua", text: `AAAAAA!! A ${monster.name}! It's here! Aqua's Tactical Commands for you, mortal! Choose 1, 2, or 3! And protect me!`, mood: "Panicking" });
            setFear(2); setMood("Panicking");
            pendingBattleRef.current = 0;
          }, 900);
        }
        // if aqua at zero, mooching flavor
        if (aquaWallet <= 0 && Math.random() < 0.4) {
          scheduleTimeout(() => add({ id: nid(), kind: "aqua", text: "You know... a TRULY generous person would buy a goddess a drink... Just saying... A goddess is very thirsty...", mood: "Mooching" }), 600);
        }
      })();
    }, 700);
  }

  function resetSession() {
    timersRef.current.forEach((timer) => window.clearTimeout(timer));
    timersRef.current = [];
    pendingBattleRef.current = 0;
    pendingNpcRef.current = 0;
    autoTravelTokenRef.current += 1;
    replyEpochRef.current += 1;
    fulfilledWantsRef.current.clear();
    locationRef.current = "plaza";
    idCounter = 1;

    const startingAquaWallet = (Math.floor(Math.random() * 7) + 2) * 100;
    setAquaWallet(startingAquaWallet);
    setUserWallet(1000);
    setMessages([
      { id: nid(), kind: "presession", aquaWallet: startingAquaWallet },
      { id: nid(), kind: "location", name: "Central Plaza — Axel", desc: "Beautiful fountain where everyone gathers. The true social heart of Axel.", icon: "⛲" },
      { id: nid(), kind: "aqua", mood: "Cheerful (Bored)", text: "Look at this fountain! It's almost as beautiful as me — almost! The plaza is full of mortals, and a goddess is bored! I'm thinking of the Tavern or the Hot Springs! Which one, mortal?" },
    ]);
    setInput("");
    setTyping(false);
    setDrinks(5);
    setHasDrink(true);
    setInventory([]);
    setExchanges(0);
    setSinceDrink(0);
    setLocationId("plaza");
    setMood("Cheerful (Bored)");
    setMoodTurns(0);
    setIrritation(0); setEgo(0); setFear(0); setGreed(0);
    setDesires(INITIAL_DESIRES);
    setActiveQuest(null); setConversationCache([]); setShowMemory(false); setShowQuestBoard(false);
    setDice(null); setDiceCooldown(0); setLosingStreak(0);
    setBattle(null); setBattleCooldown(0); setNpcCooldown(0);
    setNextBoredomAt(5 + Math.floor(Math.random() * 4));
    setShowPresession(true);
  }

  const quickActions = [
    { label: "✨ Praise Aqua", text: "Wow Aqua, you're an amazing goddess! Your purification is incredible!" },
    { label: "💢 Call her useless", text: "You're useless, Aqua!" },
    { label: "🍷 Offer premium wine", text: "I'll buy you a premium wine for 500 Eris" },
    { label: "🎲 Dice duel 300", text: "I challenge you to a dice duel for 300 Eris" },
    { label: "🛍️ Show shop", text: "Show me what you have! How much is that?" },
    { label: "🎨 Paint something", text: "Aqua, paint something for me" },
    { label: "⚔️ Mention monster", text: "There's a monster over there! Let's fight!" },
    { label: "🏰 Go home", text: "Let's go to the Mansion to rest" },
    { label: "💧 Mention Eris", text: "Eris is really popular lately" },
    { label: "👻 Undead!", text: "There's a zombie! Undead!" },
  ];

  const intoxicationPct = Math.min(100, (drinks / 60) * 100);

  return (
    <div className="h-screen h-dvh flex flex-col bg-[#071a2e] text-slate-100 overflow-hidden">
      {/* Header */}
      <header className="h-14 shrink-0 border-b border-sky-900/60 bg-[#0a233f]/90 backdrop-blur flex items-center justify-between px-4 z-20">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl water-shimmer flex items-center justify-center text-white shadow-lg shadow-sky-500/30">
            <Droplets className="w-5 h-5" />
          </div>
          <div>
            <div className="font-display font-extrabold tracking-widest text-sky-100 leading-none">AQUA <span className="text-sky-400">//</span> DIVINE ENGINE</div>
            <div className="text-[10px] tracking-[0.2em] text-sky-400/80 font-mono2">PERSONA v2.4 • AXEL • SYSTEM INTEGRITY: ABSOLUTE</div>
          </div>
        </div>
        <div className="hidden md:flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-full bg-sky-500/15 border border-sky-500/30 text-[11px] font-mono2 text-sky-200 flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> LIVE SESSION</span>
          <span className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-[11px] font-mono2 text-amber-200">Exchange #{exchanges}</span>
          <span className="px-2.5 py-1 rounded-full bg-violet-500/15 border border-violet-500/30 text-[11px] font-mono2 text-violet-200">{intoxication}</span>
          <button onClick={() => setShowEngine(!showEngine)} className="ml-1 p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10"><Eye className="w-4 h-4" /></button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[300px_minmax(0,1fr)_340px] lg:grid-rows-[minmax(0,1fr)] overflow-hidden">
        {/* LEFT: Engine */}
        {showEngine && (
          <aside className="hidden lg:flex flex-col border-r border-sky-900/50 bg-[#081e36]/80 overflow-y-auto">
            <div className="p-4 space-y-4">
              <div className="rounded-2xl overflow-hidden border border-sky-800/60">
                <div className="relative h-36">
                  <img src={`${import.meta.env.BASE_URL}images/aqua.jpg`} alt="Aqua" className="w-full h-full object-cover object-top" />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#081e36] via-transparent to-transparent" />
                  <div className="absolute bottom-2 left-3 right-3 flex items-end justify-between">
                    <div>
                      <div className="font-display font-bold text-lg leading-none">AQUA</div>
                      <div className="text-[10px] tracking-widest text-sky-300 font-mono2">GODDESS OF WATER • ARCHPRIEST</div>
                    </div>
                    <span className="px-2 py-1 rounded-full bg-sky-500 text-white text-[10px] font-bold">LVL DIVINE</span>
                  </div>
                </div>
                <div className="p-3 bg-[#0a233f]">
                  <div className="flex items-center justify-between text-xs"><span className="text-sky-300 flex items-center gap-1"><Heart className="w-3.5 h-3.5" /> Mood</span><span className="font-semibold text-white">{mood}</span></div>
                  <div className="flex items-center justify-between text-xs mt-2"><span className="text-sky-300 flex items-center gap-1"><MapPin className="w-3.5 h-3.5" /> Location</span><span className="font-semibold text-white">{location.name}</span></div>
                </div>
              </div>

              {/* Wallets */}
              <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-3">
                <div className="flex items-center gap-2 text-amber-300 font-mono2 text-[11px] tracking-widest mb-2"><Coins className="w-4 h-4" /> WALLETS — ERIS</div>
                <div className="space-y-2">
                  <div className="flex justify-between items-center bg-black/30 rounded-xl px-3 py-2"><span className="text-xs text-sky-200">💧 Aqua</span><span className="font-mono2 font-bold text-amber-200">{aquaWallet.toLocaleString()} <span className="text-[10px] text-amber-400">Eris</span></span></div>
                  <div className="flex justify-between items-center bg-black/30 rounded-xl px-3 py-2"><span className="text-xs text-slate-200">⚔️ You (Adventurer)</span><span className="font-mono2 font-bold text-emerald-300">{userWallet.toLocaleString()} <span className="text-[10px] text-emerald-500">Eris</span></span></div>
                  <div className="text-[10px] text-slate-400 font-mono2">Aqua's tab: 50,000+ Eris (and growing) • Aqua guesses wrong about her own money</div>
                </div>
              </div>

              {/* Inventory */}
              <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-3">
                <div className="flex items-center justify-between text-emerald-300 font-mono2 text-[11px] tracking-widest mb-2">
                  <span>🎒 INVENTORY</span><span>{inventory.length} item{inventory.length === 1 ? "" : "s"}</span>
                </div>
                {inventory.length === 0
                  ? <div className="text-[11px] text-slate-500">Nothing in the pack yet.</div>
                  : <ul className="space-y-1 text-xs text-slate-200">{inventory.map((item, index) => <li key={`${item}-${index}`} className="flex justify-between gap-2"><span>{item}</span><span className="text-emerald-400">×1</span></li>)}</ul>}
              </div>

              {/* Drink */}
              <div className="rounded-2xl border border-violet-500/20 bg-violet-500/5 p-3">
                <div className="flex items-center justify-between mb-2"><span className="flex items-center gap-2 text-violet-300 font-mono2 text-[11px] tracking-widest"><Wine className="w-4 h-4" /> DRINK STATE</span><span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${hasDrink ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30" : "bg-rose-500/20 text-rose-300 border border-rose-500/30"}`}>{hasDrink ? "HAS_DRINK" : "NO_DRINK"}</span></div>
                <div className="flex justify-between text-xs mb-1"><span className="text-slate-300">Drinks consumed</span><span className="font-mono2 font-bold">{drinks}</span></div>
                <div className="h-2 rounded-full bg-black/40 overflow-hidden"><div className="h-full bg-gradient-to-r from-violet-500 to-fuchsia-400 transition-all" style={{ width: `${intoxicationPct}%` }} /></div>
                <div className="flex justify-between text-[10px] font-mono2 text-slate-400 mt-1"><span>{intoxication}</span><span>SOBER → WASTED (51+)</span></div>
                <div className="text-[10px] text-slate-400 mt-2">Goddess tolerance: 20 drinks with zero impairment. TIPSY at 31+.</div>
              </div>

              {/* Escalation */}
              <div className="rounded-2xl border border-rose-500/20 bg-rose-500/5 p-3">
                <div className="flex items-center gap-2 text-rose-300 font-mono2 text-[11px] tracking-widest mb-3"><Flame className="w-4 h-4" /> ESCALATION TRACKS</div>
                {[
                  { label: "Irritation", val: irritation, max: 4, tiers: ["Calm", "Huffy", "Indignant", "Tantrum", "Silent"] },
                  { label: "Ego", val: ego, max: 3, tiers: ["Neutral", "Smug", "Boastful", "Goddess Mode"] },
                  { label: "Fear", val: fear, max: 3, tiers: ["Brave", "Nervous", "Panicking", "Meltdown"] },
                  { label: "Greed", val: greed, max: 3, tiers: ["Neutral", "Interested", "Scheming", "Obsessed"] },
                ].map((t) => (
                  <div key={t.label} className="mb-3">
                    <div className="flex justify-between text-xs mb-1"><span className="font-semibold">{t.label}</span><span className="font-mono2 text-rose-300">{t.tiers[t.val]}</span></div>
                    <div className="flex gap-1">{Array.from({ length: t.max }).map((_, i) => <div key={i} className={`h-1.5 flex-1 rounded-full ${i < t.val ? "bg-rose-400" : "bg-white/10"}`} />)}</div>
                  </div>
                ))}
              </div>

              {/* Desires */}
              <div className="rounded-2xl border border-sky-500/20 bg-sky-500/5 p-3">
                <div className="flex items-center gap-2 text-sky-300 font-mono2 text-[11px] tracking-widest mb-3"><Brain className="w-4 h-4" /> DESIRE ENGINE</div>
                {Object.entries(desires).map(([k, v]) => (
                  <div key={k} className="flex items-center gap-2 mb-1.5">
                    <span className="w-20 text-[11px] capitalize text-slate-300">{k}</span>
                    <div className="flex-1 h-1.5 bg-black/40 rounded-full overflow-hidden"><div className={`h-full rounded-full ${v > 70 ? "bg-rose-400" : v > 40 ? "bg-amber-400" : "bg-sky-400"}`} style={{ width: `${v}%` }} /></div>
                    <span className="w-8 text-right text-[10px] font-mono2">{v}</span>
                  </div>
                ))}
                <div className="text-[10px] text-slate-400 mt-2">Desires reinforce, fade, and compete; Aqua acts on the strongest every 5–8 exchanges.</div>
              </div>

              <button onClick={resetSession} className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold flex items-center justify-center gap-2"><RefreshCw className="w-3.5 h-3.5" /> Reset Session</button>
            </div>
          </aside>
        )}

        {/* CENTER: Chat */}
        <main className="flex flex-col min-w-0 min-h-0 bg-[#071a2e]">
          {/* Aqua header */}
          <div className="shrink-0 border-b border-sky-900/50 bg-[#0a233f]/60 px-4 py-3 flex items-center gap-3">
            <div className="relative shrink-0">
              <img src={`${import.meta.env.BASE_URL}images/aqua.jpg`} alt="Aqua" className="w-11 h-11 rounded-full object-cover object-top border-2 border-sky-400 shadow-lg shadow-sky-500/30 animate-floaty" />
              <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 bg-emerald-400 border-2 border-[#0a233f] rounded-full" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap"><span className="font-display font-bold tracking-wide">AQUA</span><span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30 font-mono2">GODDESS OF WATER</span><span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 border border-white/10 font-mono2 text-slate-300">{location.icon} {location.name}</span></div>
              <div className="text-xs text-sky-300/80 truncate">Dialogue only — no asterisks. Her words paint the world. <span className="text-slate-400">You are the Fellow Adventurer / Narrator.</span></div>
            </div>
            {(locationId === "guild" || locationId === "tavern") && <button onClick={() => setShowQuestBoard((visible) => !visible)} className="shrink-0 px-2.5 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-400/30 text-[10px] text-amber-100 flex items-center gap-1.5"><ScrollText className="w-3.5 h-3.5" /> {showQuestBoard ? "Hide Board" : "Quest Board"}</button>}
            <button onClick={() => setTinyAiEnabled((enabled) => !enabled)} aria-pressed={tinyAiEnabled} title="Experimental local line ranking · downloads about 1.26 MiB on first use · only existing authored lines can be selected" className={`shrink-0 px-2.5 py-1.5 rounded-lg border text-[10px] flex items-center gap-1.5 ${tinyAiEnabled ? "bg-violet-500/20 border-violet-400/40 text-violet-100" : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"}`}><WandSparkles className="w-3.5 h-3.5" /> TinyAI {tinyAiEnabled ? "On" : "Off"}</button>
            <button onClick={() => setShowMemory((visible) => !visible)} className="shrink-0 px-2.5 py-1.5 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-400/25 text-[10px] text-cyan-100 flex items-center gap-1.5"><Brain className="w-3.5 h-3.5" /> Memory · {conversationCache.length}</button>
            <div className="hidden sm:flex items-center gap-1.5 shrink-0">
              <span className="text-[10px] font-mono2 px-2 py-1 rounded-lg bg-black/30 border border-white/10">💧 {aquaWallet} Eris</span>
              <span className="text-[10px] font-mono2 px-2 py-1 rounded-lg bg-black/30 border border-white/10">⚔️ {userWallet} Eris</span>
            </div>
          </div>

          {showQuestBoard && (locationId === "guild" || locationId === "tavern") && <section className="shrink-0 mx-3 mt-3 rounded-xl border border-amber-500/30 bg-[#1c1609]/95 p-3 shadow-lg shadow-amber-950/20" aria-label="Axel quest board">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div><div className="flex items-center gap-2 text-amber-200 font-semibold"><ScrollText className="w-4 h-4 text-amber-400" /> AXEL QUEST BOARD</div><div className="text-[10px] text-amber-100/60 mt-0.5">{locationId === "guild" ? "Beside the Adventurers' Guild reception desk" : "At the Tavern entrance"} · Open postings</div></div>
              <span className="text-[9px] px-2 py-1 rounded-full bg-amber-500/10 border border-amber-400/20 text-amber-200">{QUEST_BOARD_POSTINGS.length} JOBS</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">{QUEST_BOARD_POSTINGS.map((quest) => <article key={quest.id} className="rounded-lg border border-amber-500/15 bg-black/25 p-2.5">
              <div className="flex items-start justify-between gap-2"><h3 className="text-xs font-semibold text-amber-100">{quest.title}</h3><span className="shrink-0 text-[9px] text-slate-400">{quest.difficulty}</span></div>
              <p className="text-[11px] leading-snug text-slate-300 mt-1">{quest.objective}</p>
              <div className="flex items-center justify-between gap-2 mt-2"><span className="text-[10px] font-mono2 text-emerald-300">Reward: {quest.reward} Eris</span><button onClick={() => acceptQuest(quest.id)} disabled={Boolean(activeQuest)} className="text-[10px] px-2 py-1 rounded-md bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-40 disabled:cursor-not-allowed border border-sky-400/20 text-sky-100">{activeQuest?.id === quest.id ? "Active" : "Accept & go →"}</button></div>
            </article>)}</div>
          </section>}

          {activeQuest && <section className="shrink-0 mx-3 mt-3 rounded-xl border border-emerald-500/30 bg-[#071c17]/95 p-3 shadow-lg shadow-emerald-950/20" aria-label="Ongoing quest">
            <div className="flex items-start justify-between gap-3"><div><div className="text-[10px] uppercase tracking-widest text-emerald-300">Ongoing Quest</div><h2 className="text-sm font-semibold text-emerald-100 mt-0.5">{activeQuest.title}</h2><p className="text-xs text-slate-300 mt-1">{activeQuest.objective}</p><div className="text-[10px] text-emerald-200/70 mt-1">{locationId === activeQuest.destination ? `Objective site reached: ${activeQuest.destinationName}` : `Next: travel to ${activeQuest.destinationName}`} · Reward {activeQuest.reward} Eris</div></div><button onClick={abandonQuest} className="shrink-0 text-[10px] px-2 py-1 rounded-md border border-white/10 bg-white/5 hover:bg-rose-500/15 text-slate-300">Abandon</button></div>
            <div className="flex gap-2 mt-2">{locationId === activeQuest.destination ? <button onClick={completeQuest} className="text-[11px] px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/30 text-emerald-100">Complete objective · claim {activeQuest.reward} Eris</button> : <button onClick={() => moveTo(activeQuest.destination)} className="text-[11px] px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/25 text-sky-100">Travel to objective →</button>}</div>
          </section>}

          {showMemory && <section className="shrink-0 mx-3 mt-3 max-h-56 overflow-y-auto rounded-xl border border-cyan-500/25 bg-[#071922]/95 p-3" aria-label="Conversation memory cache">
            <div className="flex items-center justify-between gap-2 mb-2"><div><div className="flex items-center gap-2 text-cyan-200 font-semibold"><Brain className="w-4 h-4 text-cyan-400" /> RECENT MEMORY CACHE</div><div className="text-[10px] text-cyan-100/60 mt-0.5">Local only · last 6 exchanges/events · reset clears it</div></div><button onClick={() => setConversationCache([])} className="text-[10px] px-2 py-1 rounded-md border border-white/10 bg-white/5 hover:bg-white/10 text-slate-300">Clear cache</button></div>
            {activeQuest && <div className="mb-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-2.5 py-2 text-[11px] text-emerald-100"><span className="font-semibold">Still active:</span> {activeQuest.title} — {locationId === activeQuest.destination ? "objective site reached" : `next stop ${activeQuest.destinationName}`}.</div>}
            {conversationCache.length === 0 ? <div className="text-[11px] text-slate-400">Nothing cached yet. Talk to Aqua to start the session memory.</div> : <div className="space-y-2">{[...conversationCache].reverse().map((entry) => <article key={entry.id} className="rounded-lg border border-white/5 bg-black/20 px-2.5 py-2">
              <div className="flex items-center justify-between gap-2 text-[9px] uppercase tracking-wider text-cyan-300/70"><span>{entry.kind === "event" ? "Session event" : "You said"}</span><span>{entry.location} · {entry.mood}</span></div>
              <div className="text-[11px] text-slate-200 mt-1">{entry.summary}</div>
              {entry.topics.length > 0 && <div className="text-[9px] text-slate-500 mt-0.5">Context: {entry.topics.join(", ")}</div>}
              {entry.replies.map((reply, index) => <div key={index} className="text-[11px] text-sky-100/80 mt-1">Aqua: {reply}</div>)}
            </article>)}</div>}
          </section>}

          {/* Messages */}
          <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 sm:px-4 py-4 space-y-3 bg-[radial-gradient(ellipse_at_top,rgba(14,165,233,0.08),transparent_60%)]">
            {messages.map((m) => {
              if (m.kind === "presession") return (
                <div key={m.id} className="rounded-2xl border border-amber-500/30 bg-[#1a1207]/90 overflow-hidden">
                  <button onClick={() => setShowPresession(!showPresession)} className="w-full flex items-center justify-between px-4 py-3 bg-amber-500/10">
                    <span className="flex items-center gap-2 font-mono2 text-xs tracking-widest text-amber-300"><ScrollText className="w-4 h-4" /> ⫸ INTERNAL REVIEW CONFIRMATION — PRE-SESSION SYNTHESIS</span>
                    {showPresession ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </button>
                  {showPresession && (
                    <div className="p-4 font-mono2 text-[11px] leading-relaxed text-amber-100/90 space-y-2">
                      <div><span className="text-amber-400">1. ESCALATION TRACKS (Tier 3):</span> {PRE_SESSION.tracks}</div>
                      <div><span className="text-amber-400">2. SYSTEM INTEGRITY:</span> {PRE_SESSION.integrity}</div>
                      <div><span className="text-amber-400">3. DESIRE TYPES and TRIGGERS:</span> {PRE_SESSION.desires}</div>
                      <div><span className="text-amber-400">4. ALCOHOL SUPPRESSION:</span> {PRE_SESSION.suppression}</div>
                      <div><span className="text-amber-400">5. AQUA ROLL 6 WEIGHT:</span> {PRE_SESSION.roll6}</div>
                      <div><span className="text-amber-400">6. NPC DISPLAY DRAWS WHEN:</span> {PRE_SESSION.npc}</div>
                      <div><span className="text-amber-400">7. OUTPUT FORMAT RULE:</span> {PRE_SESSION.output}</div>
                      <div><span className="text-amber-400">8. A NEW LOCATION RULE:</span> {PRE_SESSION.arrival}</div>
                      <div><span className="text-amber-400">9. BATTLE RESOLUTION TRIGGER:</span> {PRE_SESSION.battle}</div>
                      <div className="pt-2 border-t border-amber-500/20 flex flex-wrap gap-x-4 gap-y-1">
                        <span>REVIEW: <span className="text-emerald-400 font-bold">PASSED</span></span>
                        <span>Wallet: <span className="text-amber-300">{m.aquaWallet} Eris</span></span>
                        <span>Status: Drinking 5 | HAS Drink</span>
                        <span>Mood: Cheerful (Bored)</span>
                      </div>
                      <div className="text-slate-400">KEY CONSTRAINTS: Dialogue only, no asterisks • Max 8 sentences • NPC: Use display format • Pursue your own desires</div>
                    </div>
                  )}
                </div>
              );
              if (m.kind === "location") return (
                <div key={m.id} className="flex justify-center"><div className="px-4 py-2 rounded-full bg-sky-500/10 border border-sky-500/25 text-xs font-mono2 text-sky-200 flex items-center gap-2"><MapPin className="w-3.5 h-3.5" /> {m.icon} {m.name} — {m.desc}</div></div>
              );
              if (m.kind === "user") return (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[85%] sm:max-w-[75%]">
                    <div className="text-[10px] font-mono2 tracking-widest text-slate-400 text-right mb-1">YOU — FELLOW ADVENTURER (NARRATOR)</div>
                    <div className="rounded-2xl rounded-br-md bg-slate-100 text-slate-900 px-4 py-3 text-sm leading-relaxed shadow-lg">{m.text}</div>
                    <div className="text-[10px] text-slate-500 text-right mt-1">*asterisks allowed for you*</div>
                  </div>
                </div>
              );
              if (m.kind === "aqua") return (
                <div key={m.id} className="flex gap-2.5">
                  <img src={`${import.meta.env.BASE_URL}images/aqua.jpg`} alt="" className="w-8 h-8 rounded-full object-cover object-top border border-sky-400/50 shrink-0 mt-1" />
                  <div className="max-w-[85%] sm:max-w-[75%]">
                    <div className="flex items-center gap-2 mb-1"><span className="text-[10px] font-mono2 tracking-widest text-sky-300">AQUA — GODDESS OF WATER</span>{m.mood && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/25 text-sky-200">{m.mood}</span>}</div>
                    {m.autonomyPlan && <div className="text-[10px] uppercase tracking-widest text-cyan-300/80 mb-1">{m.autonomyPlan.category.replace(/_/g, " ")} · desire: {m.autonomyPlan.desire}</div>}
                    <div className="rounded-2xl rounded-tl-md bg-gradient-to-br from-sky-500/20 to-cyan-500/10 border border-sky-400/25 px-4 py-3 text-sm leading-relaxed text-sky-50 shadow-lg shadow-sky-900/20">{m.text}</div>
                    {m.autonomyPlan?.destination && <button onClick={() => { autoTravelTokenRef.current += 1; add({ id: nid(), kind: "aqua", text: "All right, I'll stay here for now. But I'm keeping that idea in mind!", mood: "Reluctant" }); }} className="mt-2 px-3 py-1.5 rounded-full text-xs bg-white/5 hover:bg-rose-500/15 border border-white/10 text-slate-300">Cancel this plan</button>}
                    {m.suggestedLocation && <button onClick={() => moveTo(m.suggestedLocation!)} className="mt-2 ml-2 px-3 py-1.5 rounded-full text-xs bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-sky-100">Join Aqua at {LOCATIONS.find((loc) => loc.id === m.suggestedLocation)?.name ?? "her destination"} →</button>}
                  </div>
                </div>
              );
              if (m.kind === "wallet") return (
                <div key={m.id} className="flex justify-center"><div className="w-full max-w-md rounded-xl border border-amber-500/30 bg-black/60 p-3 font-mono2 text-xs">
                  <div className="text-amber-300 font-bold tracking-widest mb-1">=====================</div>
                  <div className="text-amber-200 font-bold">{m.title}</div>
                  <div className="text-slate-400 my-1">---------------------</div>
                  {m.lines.map((l, i) => <div key={i} className="text-slate-200">{l}</div>)}
                  <div className="text-slate-400 my-1">---------------------</div>
                  <div className="text-amber-300">=====================</div>
                </div></div>
              );
              if (m.kind === "activity") return (
                <div key={m.id} className="flex justify-center"><div className="w-full max-w-md rounded-xl border border-cyan-500/25 bg-[#071a25]/90 p-4">
                  <div className="text-[10px] font-mono2 uppercase tracking-widest text-cyan-300 mb-1">{m.category.replace(/_/g, " ")} · ACTION</div>
                  <div className="text-cyan-100 font-semibold">{m.title}</div>
                  <ul className="mt-2 space-y-1 text-sm text-slate-300">{m.details.map((detail, index) => <li key={index}>• {detail}</li>)}</ul>
                </div></div>
              );
              if (m.kind === "want") return (
                <div key={m.id} className="flex justify-center"><div className="w-full max-w-md rounded-xl border border-amber-500/30 bg-[#201706]/90 p-4">
                  <div className="text-[10px] font-mono2 uppercase tracking-widest text-amber-300 mb-1">want something · desire: {m.want.kind}</div>
                  <div className="text-amber-100 font-semibold">Aqua wants {m.want.name}</div>
                  <div className="text-sm text-slate-300 mt-1">{m.want.price} Eris · {m.fulfilled ? "fulfilled" : `Available at ${m.want.kind === "item" ? "the Shopping District" : "the Tavern"}`}</div>
                  {!m.fulfilled && <button onClick={() => fulfillWant(m.want, "user", m.id)} className="mt-3 px-3 py-1.5 rounded-full text-xs bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-100">Buy it for Aqua</button>}
                </div></div>
              );
              if (m.kind === "shop") {
                const shop = SHOPS[m.shopId];
                return (
                  <div key={m.id} className="flex justify-center"><div className="w-full max-w-md rounded-xl border border-emerald-500/30 bg-[#071a12]/90 p-4 font-mono2 text-xs">
                    <div className="text-emerald-400 text-center tracking-widest mb-1">◆─◆─◆─◆─◆─◆─◆─◆─◆─◆─◆─◆</div>
                    <div className="text-emerald-200 font-bold text-center">{shop.name}</div>
                    <div className="text-slate-500 text-center my-1">---------------------</div>
                    <div className="space-y-1.5">{shop.items.map((it) => (
                      <button key={it.name} onClick={() => buyItem(m.shopId, it.name, it.price)} className="w-full flex justify-between items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-white/5 text-left group">
                        <span><span className="text-slate-100 group-hover:text-emerald-200">{it.name}</span> <span className="text-slate-500 text-[10px]">({it.note})</span></span>
                        <span className="text-amber-300 font-bold shrink-0">{it.price} Eris</span>
                      </button>
                    ))}</div>
                    <div className="text-slate-500 text-center my-1">---------------------</div>
                    <div className="text-emerald-400 text-center tracking-widest">◆─◆─◆─◆─◆─◆─◆─◆─◆─◆─◆─◆</div>
                    <div className="text-center text-[10px] text-slate-400 mt-1">Click an item to buy it for Aqua</div>
                  </div></div>
                );
              }
              if (m.kind === "dice") return (
                <div key={m.id} className="flex justify-center"><div className="w-full max-w-md rounded-2xl border border-violet-500/30 bg-[#150a2e]/90 p-4">
                  <div className="text-center font-mono2 text-xs tracking-widest text-violet-300 mb-2">--- Round {m.round} of 3 ---</div>
                  <div className="flex items-center justify-center gap-6">
                    <div className="text-center"><div className="text-5xl animate-dice inline-block">{DICE_FACE[m.aquaRoll]}</div><div className="text-xs font-mono2 mt-1 text-sky-300">AQUA 🎲 {m.aquaRoll}</div></div>
                    <div className="text-slate-500 font-mono2 text-xs">VS</div>
                    <div className="text-center"><div className="text-5xl animate-dice inline-block">{DICE_FACE[m.userRoll]}</div><div className="text-xs font-mono2 mt-1 text-slate-200">YOU 🎲 {m.userRoll}</div></div>
                  </div>
                  <div className="text-center mt-3 font-bold">{m.winner === "tie" ? "🤝 Tie — reroll!" : m.winner === "aqua" ? "👑 Aqua wins the round!" : "👑 You win the round!"}</div>
                  <div className="text-center text-xs font-mono2 text-slate-400 mt-1">Score: Aqua {m.aquaScore} — {m.userScore} You • Bet: {m.bet} Eris</div>
                  {m.final && <div className="mt-3 pt-3 border-t border-violet-500/20 font-mono2 text-[11px] text-center space-y-0.5">
                    <div className="text-violet-300 font-bold tracking-widest">FINAL RESULT</div>
                    {m.history.map((h, i) => <div key={i} className="text-slate-300">Round {i + 1}: Aqua {h.a} - {h.u} You</div>)}
                    {m.history.length < 3 && <div className="text-slate-500">Round 3: ---</div>}
                    <div className="text-amber-300 font-bold pt-1">WINNER: 👑{m.aquaScore >= 2 ? "AQUA" : "YOU"}!👑</div>
                  </div>}
                  {!m.final && <div className="text-center text-[11px] text-slate-400 mt-2">Say "roll" to continue — one round per response</div>}
                </div></div>
              );
              if (m.kind === "npc") return (
                <div key={m.id} className="flex justify-center"><div className="w-full max-w-md rounded-xl border border-slate-500/30 bg-slate-900/80 p-3 font-mono2 text-xs">
                  <div className="text-slate-400 text-center">◆─────────────────◆</div>
                  <div className="text-slate-100 font-bold mt-1">🗨️ {m.name}</div>
                  <div className="text-slate-200 italic mt-1">"{m.text}"</div>
                  <div className="text-slate-400 mt-1">❋{m.mood}❋</div>
                  <div className="text-slate-400 text-center mt-1">◆─────────────────◆</div>
                </div></div>
              );
              if (m.kind === "battle") return (
                <div key={m.id} className="flex justify-center"><div className="w-full max-w-lg rounded-2xl border border-rose-500/40 bg-[#2a0a12]/90 p-4">
                  <div className="text-center font-mono2 text-[11px] tracking-widest text-rose-300">⚔️ ── ❖ ── MONSTER ENCOUNTER ── ❖ ── ⚔️</div>
                  <div className="text-center font-display font-bold text-lg mt-1">{m.monster}</div>
                  <div className="text-center text-sm text-rose-100/90 mt-1">{m.desc}</div>
                  {!m.resolved ? <>
                    <div className="grid grid-cols-2 gap-2 mt-3 text-xs font-mono2">
                      <div className="rounded-lg bg-black/40 p-2"><div className="text-sky-300">Aqua</div><div>Health: {m.aquaHp}</div></div>
                      <div className="rounded-lg bg-black/40 p-2"><div className="text-slate-200">You</div><div>Health: {m.userHp}</div></div>
                    </div>
                    <div className="mt-3">
                      <div className="text-[11px] font-mono2 tracking-widest text-amber-300 mb-2">AQUA'S TACTICAL COMMANDS FOR USER:</div>
                      <div className="space-y-1.5">{m.commands.map((c, i) => <button key={i} onClick={() => processUser(String(i + 1))} className="w-full text-left px-3 py-2 rounded-xl bg-white/5 hover:bg-rose-500/20 border border-white/10 text-sm">{c}</button>)}</div>
                    </div>
                    <div className="text-center text-[11px] font-mono2 text-slate-400 mt-2">Round {m.round} / {m.max} — Choose 1, 2, or 3</div>
                  </> : <>
                    <div className={`text-center mt-3 font-mono2 text-xs ${m.outcome === "victory" ? "text-emerald-300" : "text-amber-300"}`}>
                      {m.outcome === "victory" ? "❖ ── ⚔️ VICTORY ── ❖" : m.outcome === "defeat" ? "❖ ── RETREAT ── ❖" : "❖ ── ESCAPED ── ❖"}
                    </div>
                    {m.outcome === "victory" && <div className="text-center font-mono2 text-sm mt-1">{m.eris} Eris found — {m.loot} added to inventory</div>}
                    <div className="text-center text-xs text-slate-400 mt-1">Encounter cooldown: 2–3 exchanges</div>
                  </>}
                </div></div>
              );
              if (m.kind === "painting") return (
                <div key={m.id} className="flex justify-center"><div className="w-full max-w-lg rounded-2xl border border-amber-500/30 bg-[#1a1207]/90 p-4">
                  <div className="flex items-center gap-2 text-amber-300 font-mono2 text-xs tracking-widest mb-2"><Palette className="w-4 h-4" /> {m.title}</div>
                  <pre className="font-mono2 text-[10px] sm:text-xs leading-tight text-amber-100 overflow-x-auto whitespace-pre">{m.art}</pre>
                  <div className="text-center text-[10px] text-slate-400 mt-2 font-mono2">ASCII art — genuinely beautiful, god-tier talent</div>
                </div></div>
              );
              return null;
            })}
            {typing && <div className="flex gap-2.5"><img src={`${import.meta.env.BASE_URL}images/aqua.jpg`} alt="" className="w-8 h-8 rounded-full object-cover object-top border border-sky-400/50" /><div className="rounded-2xl rounded-tl-md bg-sky-500/10 border border-sky-400/20 px-4 py-3 text-sm text-sky-300 flex items-center gap-2"><span className="flex gap-1"><span className="w-1.5 h-1.5 bg-sky-400 rounded-full animate-bounce" /><span className="w-1.5 h-1.5 bg-sky-400 rounded-full animate-bounce" style={{ animationDelay: "0.15s" }} /><span className="w-1.5 h-1.5 bg-sky-400 rounded-full animate-bounce" style={{ animationDelay: "0.3s" }} /></span> Aqua is thinking...</div></div>}
          </div>

          {/* Quick actions */}
          <div className="shrink-0 px-3 pt-2 pb-1 flex gap-1.5 overflow-x-auto">
            {quickActions.map((q) => <button key={q.label} onClick={() => processUser(q.text)} className="shrink-0 px-2.5 py-1.5 rounded-full bg-white/5 hover:bg-sky-500/20 border border-white/10 hover:border-sky-500/40 text-[11px] font-medium transition">{q.label}</button>)}
          </div>

          {/* Input */}
          <div className="shrink-0 p-3 border-t border-sky-900/50 bg-[#0a233f]/80">
            <form onSubmit={(e) => { e.preventDefault(); processUser(input); setInput(""); }} className="flex gap-2">
              <div className="flex-1 relative">
                <MessageCircle className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Speak to Aqua... or narrate with *asterisks* — she will react!" className="w-full pl-9 pr-3 py-3 rounded-xl bg-black/40 border border-white/10 focus:border-sky-500/50 focus:outline-none text-sm placeholder:text-slate-500" />
              </div>
              <button type="submit" className="px-4 py-3 rounded-xl water-shimmer text-white font-bold flex items-center gap-2 shadow-lg shadow-sky-500/25 hover:opacity-90"><Send className="w-4 h-4" /><span className="hidden sm:inline">Send</span></button>
            </form>
            <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2 text-[10px] font-mono2 text-slate-500">
              <span>Try: "go to the Tavern" • "roll" (dice) • "1/2/3" (battle) • "show me what you have"</span>
              <span className="ml-auto">Aqua may set off on her own • Say “wait” to stop her</span>
            </div>
          </div>
        </main>

        {/* RIGHT: Map */}
        <aside className="hidden xl:flex flex-col border-l border-sky-900/50 bg-[#081e36]/80 overflow-hidden">
          <div className="p-3 border-b border-sky-900/50">
            <div className="rounded-2xl overflow-hidden relative h-28">
              <img src={`${import.meta.env.BASE_URL}images/axel.jpg`} alt="Axel" className="w-full h-full object-cover" />
              <div className="absolute inset-0 bg-gradient-to-t from-[#081e36] to-transparent" />
              <div className="absolute bottom-2 left-3"><div className="font-display font-bold">AXEL</div><div className="text-[10px] font-mono2 tracking-widest text-sky-300">MAP OF THE TOWN • CLICK TO TRAVEL</div></div>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-1">
            <div className="text-[10px] font-mono2 tracking-widest text-sky-400 px-1 mb-1">— INSIDE AXEL —</div>
            {LOCATIONS.filter((l) => !l.outside).map((l) => (
              <button key={l.id} onClick={() => moveTo(l.id)} className={`w-full text-left px-3 py-2.5 rounded-xl border transition ${l.id === locationId ? "bg-sky-500/20 border-sky-400/50" : "bg-white/[0.03] border-white/5 hover:bg-white/[0.07]"}`}>
                <div className="flex items-center justify-between"><span className="text-sm font-semibold flex items-center gap-2"><span>{l.icon}</span>{l.name}</span>{l.id === locationId && <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-sky-500 text-white font-bold">HERE</span>}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">{l.direction}</div>
                {l.id === locationId && <div className="text-[11px] text-sky-200/80 mt-1 leading-snug">{l.desc}</div>}
              </button>
            ))}
            <div className="text-[10px] font-mono2 tracking-widest text-amber-400 px-1 mt-3 mb-1">— ROAD TO ALCANRETIA (OUTSIDE) —</div>
            {LOCATIONS.filter((l) => l.outside).map((l) => (
              <button key={l.id} onClick={() => moveTo(l.id)} className={`w-full text-left px-3 py-2.5 rounded-xl border transition ${l.id === locationId ? "bg-amber-500/20 border-amber-400/50" : "bg-white/[0.03] border-white/5 hover:bg-white/[0.07]"}`}>
                <div className="flex items-center justify-between"><span className="text-sm font-semibold flex items-center gap-2"><span>{l.icon}</span>{l.name}</span>{l.id === locationId && <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-amber-500 text-black font-bold">HERE</span>}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">{l.direction} • ⚔️ monsters possible</div>
              </button>
            ))}
          </div>
          <div className="p-3 border-t border-sky-900/50 space-y-2">
            <div className="text-[10px] font-mono2 tracking-widest text-slate-400">RELATIONAL MATRIX</div>
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              {["Kazuma — Shut-in NEET", "Megumin — Partner in crime", "Darkness — Lalatina", "Eris — Pads her chest", "Axis Order — My children", "Wiz / Vanir — Purify!"].map((r) => <div key={r} className="px-2 py-1.5 rounded-lg bg-white/5 border border-white/5">{r}</div>)}
            </div>
            <div className="text-[10px] text-slate-500 leading-snug">Aqua reacts to your tone: cynical → Kazuma, kind → Axis recruit, boastful → rival, clueless → newbie.</div>
          </div>
        </aside>
      </div>

      {/* Mobile map strip */}
      <div className="xl:hidden shrink-0 border-t border-sky-900/50 bg-[#0a233f]/80 px-3 py-2 flex gap-1.5 overflow-x-auto">
        {LOCATIONS.slice(0, 12).map((l) => <button key={l.id} onClick={() => moveTo(l.id)} className={`shrink-0 px-2.5 py-1.5 rounded-full text-[11px] border ${l.id === locationId ? "bg-sky-500 text-white border-sky-400" : "bg-white/5 border-white/10"}`}>{l.icon} {l.name}</button>)}
      </div>
    </div>
  );
}
