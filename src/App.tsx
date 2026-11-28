import { useEffect, useRef, useState } from "react";
import {
  Droplets, Coins, Wine, MapPin, Palette, Heart,
  Brain, RefreshCw, Send, ChevronDown, ChevronUp,
  ScrollText, MessageCircle, Eye, Flame
} from "lucide-react";
import { LOCATIONS, SHOPS, ASCII_ARTS, NPC_LINES, MONSTERS, TACTICALS, PRE_SESSION } from "./engine/data";
import { weightedAquaRoll, userRoll, pick, intoxicationLevel, applyIntoxication, analyze, LINES, BOREDOM_DESIRES, ARRIVAL_LINES } from "./engine/logic";

type Msg =
  | { id: number; kind: "user"; text: string }
  | { id: number; kind: "aqua"; text: string; mood?: string }
  | { id: number; kind: "wallet"; title: string; lines: string[]; aqua: number; user: number }
  | { id: number; kind: "shop"; shopId: string }
  | { id: number; kind: "dice"; bet: number; round: number; aquaRoll: number; userRoll: number; winner: "aqua" | "user" | "tie"; aquaScore: number; userScore: number; final?: boolean; history: { a: number; u: number }[] }
  | { id: number; kind: "npc"; name: string; text: string; mood: string }
  | { id: number; kind: "battle"; monster: string; desc: string; round: number; max: number; aquaHp: string; userHp: string; commands: string[]; resolved?: boolean; loot?: string; eris?: number }
  | { id: number; kind: "painting"; title: string; art: string }
  | { id: number; kind: "location"; name: string; desc: string; icon: string }
  | { id: number; kind: "presession"; aquaWallet: number };

let idCounter = 1;
const nid = () => idCounter++;

const DICE_FACE = ["", "⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];

export default function App() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [typing, setTyping] = useState(false);
  const [aquaWallet, setAquaWallet] = useState(() => {
    const r = Math.floor(Math.random() * 7) + 2; // 200-800
    return r * 100;
  });
  const [userWallet, setUserWallet] = useState(1000);
  const [drinks, setDrinks] = useState(5);
  const [hasDrink, setHasDrink] = useState(true);
  const [exchanges, setExchanges] = useState(0);
  const [sinceDrink, setSinceDrink] = useState(0);
  const [locationId, setLocationId] = useState("plaza");
  const [mood, setMood] = useState("Cheerful (Bored)");
  const [irritation, setIrritation] = useState(0);
  const [ego, setEgo] = useState(0);
  const [fear, setFear] = useState(0);
  const [greed, setGreed] = useState(0);
  const [desires, setDesires] = useState({ romance: 20, reading: 30, quest: 25, hunger: 35, alcohol: 10, rest: 15, creative: 20, social: 40, material: 30 });
  const [dice, setDice] = useState<null | { bet: number; round: number; aScore: number; uScore: number; history: { a: number; u: number }[] }>(null);
  const [diceCooldown, setDiceCooldown] = useState(0);
  const [losingStreak, setLosingStreak] = useState(0);
  const [battle, setBattle] = useState<null | { monster: typeof MONSTERS[0]; round: number; max: number }>(null);
  const [battleCooldown, setBattleCooldown] = useState(0);
  const [npcCooldown, setNpcCooldown] = useState(0);
  const [boredomCycle, setBoredomCycle] = useState(0);
  const [showPresession, setShowPresession] = useState(true);
  const [showEngine, setShowEngine] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingBattleRef = useRef(0);
  const pendingNpcRef = useRef(0);
  const location = LOCATIONS.find((l) => l.id === locationId) || LOCATIONS[0];
  const intoxication = intoxicationLevel(drinks);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, typing]);

  useEffect(() => {
    // initial session
    const initialWallet = aquaWallet;
    const init: Msg[] = [
      { id: nid(), kind: "presession", aquaWallet: initialWallet },
      { id: nid(), kind: "location", name: "Central Plaza — Axel", desc: "Beautiful fountain where everyone gathers. The true social heart of Axel.", icon: "⛲" },
      {
        id: nid(), kind: "aqua", mood: "Cheerful (Bored)",
        text: "Look at this fountain! It's almost as beautiful as me — almost! The water sparkles, the plaza is full of mortals, and a goddess is bored! Oh? A new face? Hmph! I am Aqua, the great Goddess of Water, blessed deity of water! I'm thinking of going to the Tavern to gather information... or the Hot Springs to relax! Which one, mortal?",
      },
    ];
    setMessages(init);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const add = (m: Msg) => setMessages((p) => [...p, m]);

  function updateTracks(triggers: string[]) {
    let irr = irritation, eg = ego, fr = fear, gr = greed;
    let newMood = mood;
    if (triggers.includes("useless")) { irr = Math.min(4, irr + 2); newMood = "Crying / Indignant"; fr = Math.max(fr, 0); }
    if (triggers.includes("insult")) { irr = Math.min(4, irr + 1); newMood = "Huffy"; }
    if (triggers.includes("praise") || triggers.includes("flirt")) { eg = Math.min(3, eg + 1); irr = Math.max(0, irr - 1); newMood = eg >= 3 ? "Full Goddess Mode" : eg === 2 ? "Boastful" : "Smug"; }
    if (triggers.includes("undead")) { fr = Math.min(3, fr + 1); newMood = fr >= 3 ? "Full Meltdown" : fr === 2 ? "Panicking" : "Nervous"; }
    if (triggers.includes("money") || triggers.includes("shop")) { gr = Math.min(3, gr + 1); }
    if (triggers.includes("alcohol_offer")) { newMood = "Overjoyed"; irr = 0; eg = Math.min(3, eg + 1); }
    if (triggers.includes("axis_insult")) { newMood = "Genuinely Hurt"; irr = Math.min(4, irr + 1); }
    if (triggers.includes("eris")) { newMood = "Jealous / Petty"; }
    if (triggers.includes("rest")) { newMood = "Tired / Longing for Home"; }
    setIrritation(irr); setEgo(eg); setFear(fr); setGreed(gr); setMood(newMood);
    // desires
    setDesires((d) => {
      const nd = { ...d };
      if (triggers.includes("quest")) nd.quest = Math.min(100, nd.quest + 25);
      if (triggers.includes("food")) nd.hunger = Math.min(100, nd.hunger + 30);
      if (triggers.includes("paint")) nd.creative = Math.min(100, nd.creative + 40);
      if (triggers.includes("shop") || triggers.includes("money")) nd.material = Math.min(100, nd.material + 25);
      if (triggers.includes("rest")) nd.rest = Math.min(100, nd.rest + 35);
      if (triggers.includes("praise") || triggers.includes("flirt")) nd.romance = Math.min(100, nd.romance + 15);
      if (triggers.includes("alcohol_ask")) nd.alcohol = Math.min(100, nd.alcohol + 20);
      if (locationId === "tavern") nd.alcohol = Math.min(100, nd.alcohol + 15);
      if (locationId === "mansion") { nd.rest = Math.max(0, nd.rest - 20); nd.alcohol = Math.max(0, nd.alcohol - 30); }
      return nd;
    });
    return { irr, eg, fr, gr, newMood };
  }

  function aquaLineFor(triggers: string[], tracks: { irr: number; eg: number; fr: number }): string {
    let primary = triggers[0] || "generic";
    // priority overrides
    if (triggers.includes("useless")) primary = "useless";
    else if (triggers.includes("alcohol_offer")) primary = "alcohol_offer";
    else if (triggers.includes("axis_insult")) primary = "axis_insult";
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

    let base = pick(LINES[primary] || LINES.generic);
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
    if (sentences.length > 8) return sentences.slice(0, 8).join(" ");
    return base;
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
      setTimeout(() => {
        add({ id: nid(), kind: "aqua", text: reaction, mood: aquaWon ? "Boastful" : "Tantrum" });
        add({ id: nid(), kind: "wallet", title: aquaWon ? "🪙 WALLET UPDATE — AQUA WINS!" : "🪙 WALLET UPDATE — AQUA LOSES", lines: [`Bet: ${currentDice.bet} Eris`, `Aqua: ${oldA} → ${newA} Eris`, `You: ${oldU} → ${newU} Eris`], aqua: newA, user: newU });
        setTimeout(() => {
          const post = aquaWon
            ? "A-HA-HA! I WON! I am the Goddess of Dice! Pay up, mortal! Pay up! I will spend this on top-shelf bubbly immediately! A goddess celebrates victory properly!"
            : losingStreak >= 2
              ? "Why... why does this keep happening? I'm a GODDESS... uuuu... Best of 5! We said best of 5! You cheated! I saw you switch the dice! ...D-double or nothing? Come on! One more game! Please?"
              : "UWAAAAAAH! Why does this always happen to meeeee! Best of 5! We said best of 5! ...Whatever! A goddess doesn't care about mortal money! ...Can you lend me 500 Eris?";
          add({ id: nid(), kind: "aqua", text: post, mood: aquaWon ? "Full Goddess Mode" : "Crying" });
        }, 400);
      }, 350);
    } else {
      setTimeout(() => add({ id: nid(), kind: "aqua", text: reaction, mood: winner === "aqua" ? "Smug" : "Indignant" }), 350);
    }
  }

  function startDice(bet = 300) {
    if (losingStreak >= 4) {
      add({ id: nid(), kind: "aqua", text: "Dice are a mortal game beneath a goddess anyway! I never liked them! I was just humoring you! Hmph!", mood: "Huffy" });
      return;
    }
    if (diceCooldown > 0 && losingStreak > 0) {
      // hesitant but accepts
    }
    const d = { bet, round: 1, aScore: 0, uScore: 0, history: [] as { a: number; u: number }[] };
    setDice(d);
    add({ id: nid(), kind: "aqua", text: `🎲 DICE DUEL! 🎲 Aqua vs You — Bet: ${bet} Eris — Best of 3 — ROLL! A goddess never backs down! Watch me crush you, mortal!`, mood: "Boastful" });
    setTimeout(() => handleDiceRoll(d), 600);
  }

  function handleBattleChoice(choice: number) {
    if (!battle) return;
    const newRound = battle.round + 1;
    const isFinal = newRound >= battle.max;
    if (isFinal) {
      const loot = battle.monster.loot;
      const eris = battle.monster.eris;
      const oldU = userWallet;
      setUserWallet(oldU + eris);
      setBattle(null);
      setBattleCooldown(3);
      add({ id: nid(), kind: "battle", monster: battle.monster.name, desc: "Defeated! The monster collapses in a heap. Aqua's divine light fades.", round: newRound, max: battle.max, aquaHp: "Divinely Fine", userHp: "Brave & Bruised", commands: [], resolved: true, loot, eris });
      setTimeout(() => {
        add({ id: nid(), kind: "aqua", text: `We did it! I mean — I did it! A goddess purified it! Praise me! Praise me! We found ${loot} and ${eris} Eris! I deserve 70%!`, mood: "Victory Gloating" });
        add({ id: nid(), kind: "wallet", title: "💰 QUEST REWARD", lines: [`${loot} found`, `Reward: +${eris} Eris (for You)`, `You: ${oldU} → ${oldU + eris} Eris`], aqua: aquaWallet, user: oldU + eris });
      }, 400);
    } else {
      const cmds = TACTICALS[newRound % TACTICALS.length];
      setBattle({ ...battle, round: newRound });
      add({ id: nid(), kind: "battle", monster: battle.monster.name, desc: choice === 1 ? "You strike! The monster staggers! Aqua cheers loudly!" : choice === 2 ? "Aqua casts Purification! Divine light burns the monster!" : "You retreat! The monster loses track of you!", round: newRound, max: battle.max, aquaHp: newRound > 1 ? "Slightly Scuffed" : "Divinely Fine", userHp: newRound > 1 ? "Brave & Bruised" : "Ready", commands: cmds });
      setTimeout(() => add({ id: nid(), kind: "aqua", text: "Keep going! Don't let it touch me! A goddess is charging her next spell! Praise me while I work!", mood: "Panicking" }), 350);
    }
  }

  function moveTo(locId: string) {
    if (locId === locationId) return;
    const loc = LOCATIONS.find((l) => l.id === locId);
    if (!loc) return;
    setLocationId(locId);
    pendingNpcRef.current = 0; // killswitch
    add({ id: nid(), kind: "location", name: loc.name, desc: loc.desc, icon: loc.icon });
    const arrival = ARRIVAL_LINES[locId] || loc.aquaLine;
    setTimeout(() => add({ id: nid(), kind: "aqua", text: arrival, mood: "Cheerful" }), 300);
    if (loc.outside) setBattleCooldown(0);
    else setBattle(null);
  }

  function buyItem(_shopId: string, itemName: string, price: number) {
    void _shopId;
    // Aqua wants it, user pays? Or aqua pays if she has money. Default: user buys for Aqua if aqua broke, else aqua buys.
    const aquaPays = aquaWallet >= price && Math.random() < 0.5;
    if (aquaPays) {
      const oldA = aquaWallet;
      setAquaWallet(oldA - price);
      add({ id: nid(), kind: "wallet", title: "💰 PURCHASE", lines: [`${itemName}  -${price}`, `(for Aqua)`, `Aqua: ${oldA} → ${oldA - price} Eris`], aqua: oldA - price, user: userWallet });
      add({ id: nid(), kind: "aqua", text: `Mine! Mine! A goddess bought it with her own divine money! ...Mostly! It's beautiful! Praise my excellent taste!`, mood: "Smug" });
    } else {
      if (userWallet < price) {
        add({ id: nid(), kind: "aqua", text: "You don't have enough?! A goddess is disappointed! Fellow broke people... but you should still buy it for me!", mood: "Disappointed" });
        return;
      }
      const oldU = userWallet;
      setUserWallet(oldU - price);
      // if it's alcohol, drinks increase
      let drinkAdd = 0;
      if (itemName.toLowerCase().includes("beer")) drinkAdd = 1;
      else if (itemName.toLowerCase().includes("wine") && !itemName.toLowerCase().includes("premium") && !itemName.toLowerCase().includes("top")) drinkAdd = 2;
      else if (itemName.toLowerCase().includes("premium")) drinkAdd = 5;
      else if (itemName.toLowerCase().includes("top-shelf") || itemName.toLowerCase().includes("bubbly")) drinkAdd = 10;
      if (drinkAdd > 0) { setDrinks((d) => d + drinkAdd); setHasDrink(true); setSinceDrink(0); }
      add({ id: nid(), kind: "wallet", title: "💰 PURCHASE", lines: [`${itemName}  -${price}`, `(for Aqua)`, `You: ${oldU} → ${oldU - price} Eris`], aqua: aquaWallet, user: oldU - price });
      const reactions: Record<string, string> = {
        "Cheap Beer": "I GUESS this will do... a goddess deserves better though. Hmph!",
        "Decent Wine": "Hmph! At least you understand how to treat a goddess. Not bad! I accept!",
        "Premium Wine": "You... you understand me! Finally! Someone who APPRECIATES divinity! You are my dear friend!",
        "Top-Shelf Bubbly": "I-I take back every bad thing I ever thought about you... you beautiful mortal... A goddess offers you her blessing!",
      };
      add({ id: nid(), kind: "aqua", text: reactions[itemName] || `Ooh! ${itemName}! A goddess loves it! You have excellent taste! Now buy me more!`, mood: "Overjoyed" });
    }
  }

  function processUser(raw: string) {
    const text = raw.trim();
    if (!text) return;
    add({ id: nid(), kind: "user", text });
    setTyping(true);
    const newExchanges = exchanges + 1;
    setExchanges(newExchanges);
    // cooldowns tick
    if (diceCooldown > 0) setDiceCooldown((c) => c - 1);
    if (npcCooldown > 0) setNpcCooldown((c) => c - 1);
    if (battleCooldown > 0) setBattleCooldown((c) => c - 1);
    if (pendingBattleRef.current > 0) pendingBattleRef.current -= 1;
    if (pendingNpcRef.current > 0) pendingNpcRef.current -= 1;
    // drink transition
    const newSince = sinceDrink + 1;
    setSinceDrink(newSince);
    if (hasDrink && newSince >= 6 && locationId !== "mansion") {
      setHasDrink(false);
      setTimeout(() => add({ id: nid(), kind: "aqua", text: "Uuuu... my glass is empty... A goddess is thirsty... dramatically thirsty... You should fix that, mortal...", mood: "Thirsty" }), 800);
    }

    const triggers = analyze(text);
    const tracks = updateTracks(triggers);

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
    // shop intent
    if (triggers.includes("shop") && location.shop) {
      setTyping(false);
      add({ id: nid(), kind: "shop", shopId: location.shop });
      setTimeout(() => add({ id: nid(), kind: "aqua", text: aquaLineFor(triggers, tracks), mood: tracks.newMood }), 400);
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
      if (irritation >= 3 || drinks >= 31) {
        setTyping(false);
        add({ id: nid(), kind: "aqua", text: "I-I can't paint right now! I'm too upset! Or too... hic... A goddess needs the right mood! Come back later!", mood: "Tantrum" });
        return;
      }
      const art = pick(ASCII_ARTS);
      setTyping(false);
      add({ id: nid(), kind: "aqua", text: `Watch! A goddess will paint ${art.title}! Behold true talent!`, mood: "Creative" });
      setTimeout(() => {
        add({ id: nid(), kind: "painting", title: art.title, art: art.art });
        setTimeout(() => add({ id: nid(), kind: "aqua", text: "Isn't it beautiful?! A masterpiece! God-tier art! Praise me! Praise my artistic genius! I refuse to sell this — it's priceless!", mood: "Full Goddess Mode" }), 500);
      }, 500);
      return;
    }
    // alcohol offer transaction
    if (triggers.includes("alcohol_offer")) {
      const isTop = /top|premium|bubbly/i.test(text);
      const price = isTop ? 1000 : /premium/i.test(text) ? 500 : 300;
      const drinkAdd = isTop ? 10 : /premium/i.test(text) ? 5 : 2;
      if (userWallet >= price) {
        const oldU = userWallet;
        setUserWallet(oldU - price);
        setDrinks((d) => d + drinkAdd);
        setHasDrink(true); setSinceDrink(0);
        setTyping(false);
        const line = aquaLineFor(triggers, tracks);
        add({ id: nid(), kind: "aqua", text: line, mood: "Overjoyed" });
        setTimeout(() => add({ id: nid(), kind: "wallet", title: "💰 PURCHASE — DRINK", lines: [`${isTop ? "Top-Shelf Bubbly" : "Decent Wine"}  -${price}`, `(for Aqua)`, `You: ${oldU} → ${oldU - price} Eris`], aqua: aquaWallet, user: oldU - price }), 400);
        return;
      }
    }
    // monster mention outside -> schedule battle (wait 1 exchange, then interrupt)
    if (location.outside && triggers.includes("quest") && battleCooldown === 0 && !battle) {
      pendingBattleRef.current = 1;
    }
    // boredom mechanic every 6 exchanges
    let boredomMsg: string | null = null;
    if (newExchanges % 6 === 0) {
      const desire = BOREDOM_DESIRES[boredomCycle % BOREDOM_DESIRES.length];
      setBoredomCycle((c) => c + 1);
      boredomMsg = desire.text;
      if (desire.type === "going_somewhere" && desire.location) {
        // suggest but don't auto-move; user must agree - we just show line, map click moves
      }
    }

    // NPC scheduling
    if (location.crowded && npcCooldown === 0 && Math.random() < 0.35) {
      pendingNpcRef.current = 1;
    }

    const shouldBattle = location.outside && triggers.includes("quest") && battleCooldown === 0 && !battle;
    const shouldNpc = location.crowded && npcCooldown === 0 && pendingNpcRef.current === 1;
    setTimeout(() => {
      setTyping(false);
      const line = boredomMsg && Math.random() < 0.7 ? boredomMsg : aquaLineFor(triggers, tracks);
      add({ id: nid(), kind: "aqua", text: applyIntoxication(line, drinks), mood: tracks.newMood });
      if (shouldNpc) {
        const npc = pick(NPC_LINES);
        setTimeout(() => {
          add({ id: nid(), kind: "npc", name: npc.name, text: npc.text, mood: npc.mood });
          setNpcCooldown(3);
          pendingNpcRef.current = 0;
        }, 500);
      }
      if (shouldBattle) {
        setTimeout(() => {
          const monster = pick(MONSTERS);
          const max = monster.name.includes("Golem") ? 4 : 2 + Math.floor(Math.random() * 2);
          setBattle({ monster, round: 1, max });
          add({ id: nid(), kind: "battle", monster: monster.name, desc: monster.desc, round: 1, max, aquaHp: "Divinely Fine", userHp: "Ready", commands: TACTICALS[0] });
          add({ id: nid(), kind: "aqua", text: `AAAAAA!! A ${monster.name}! It's here! Aqua's Tactical Commands for you, mortal! Choose 1, 2, or 3! And protect me!`, mood: "Panicking" });
          setFear(2); setMood("Panicking");
          pendingBattleRef.current = 0;
        }, 900);
      }
      // if aqua at zero, mooching flavor
      if (aquaWallet <= 0 && Math.random() < 0.4) {
        setTimeout(() => add({ id: nid(), kind: "aqua", text: "You know... a TRULY generous person would buy a goddess a drink... Just saying... A goddess is very thirsty...", mood: "Mooching" }), 600);
      }
    }, 700);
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
                <div className="text-[10px] text-slate-400 mt-2">Dominant desire drives behavior. Boredom cycles every 6 exchanges.</div>
              </div>

              <button onClick={() => { setMessages([]); setExchanges(0); setDrinks(5); setHasDrink(true); setIrritation(0); setEgo(0); setFear(0); setGreed(0); setDice(null); setBattle(null); setLosingStreak(0); setLocationId("plaza"); setTimeout(() => { add({ id: nid(), kind: "presession", aquaWallet }); add({ id: nid(), kind: "aqua", text: "New session! A goddess is bored again! Look at this fountain! It's almost as beautiful as me! I'm thinking of the Tavern or Hot Springs! Which one, mortal?" }); }, 100); }} className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold flex items-center justify-center gap-2"><RefreshCw className="w-3.5 h-3.5" /> Reset Session</button>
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
            <div className="hidden sm:flex items-center gap-1.5 shrink-0">
              <span className="text-[10px] font-mono2 px-2 py-1 rounded-lg bg-black/30 border border-white/10">💧 {aquaWallet} Eris</span>
              <span className="text-[10px] font-mono2 px-2 py-1 rounded-lg bg-black/30 border border-white/10">⚔️ {userWallet} Eris</span>
            </div>
          </div>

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
                    <div className="rounded-2xl rounded-tl-md bg-gradient-to-br from-sky-500/20 to-cyan-500/10 border border-sky-400/25 px-4 py-3 text-sm leading-relaxed text-sky-50 shadow-lg shadow-sky-900/20">{m.text}</div>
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
                    <div className="text-center mt-3 font-mono2 text-xs text-emerald-300">❖ ── ⚔️ ── ❖</div>
                    <div className="text-center font-mono2 text-sm mt-1">{m.eris} Eris found — {m.loot} found</div>
                    <div className="text-center text-xs text-slate-400 mt-1">Battle resolved → encounter reset (2-3 exchange cooldown)</div>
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
              <span className="ml-auto">Max 8 sentences • Dialogue only</span>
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
