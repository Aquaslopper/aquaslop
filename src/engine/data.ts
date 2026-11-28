export type Location = {
  id: string;
  name: string;
  direction: string;
  desc: string;
  aquaLine: string;
  crowded: boolean;
  outside: boolean;
  shop?: string;
  icon: string;
};

export const LOCATIONS: Location[] = [
  { id: "plaza", name: "Central Plaza", direction: "North (from Shopping District)", desc: "Beautiful fountain where everyone gathers. The true social heart of Axel.", aquaLine: "Look at this fountain! It's almost as beautiful as me — almost! The water here is pure, the air is fresh, and everyone can see a goddess when she walks by!", crowded: true, outside: false, icon: "⛲" },
  { id: "guild", name: "Adventurer's Guild", direction: "North (center of town)", desc: "Massive building at the heart of Axel, filled with adventurers. A large quest board stands beside the reception desk.", aquaLine: "The Guild! This is where real adventurers gather! And where a goddess like me gets properly appreciated! Keep up, mortal! The quest board is right over there!", crowded: true, outside: false, icon: "⚔️" },
  { id: "tavern", name: "Tavern", direction: "North (inside the Guild, back of hall)", desc: "Lifeblood of every adventurer's spirit. Quest Board at the entry.", aquaLine: "The Tavern! I mean — the place for gathering information! And... bubbly! Top-shelf bubbly! A goddess needs to hydrate, you know!", crowded: true, outside: false, shop: "tavern", icon: "🍺" },
  { id: "shopping", name: "Shopping District", direction: "West (from Guild)", desc: "Busy commercial area full of merchants and shoppers.", aquaLine: "The Shopping District! So many pretty things! Shiny stones, glass beads, hairpins! A goddess deserves pretty things, don't you think?!", crowded: true, outside: false, shop: "shopping", icon: "🛍️" },
  { id: "wiz", name: "Wiz's Magic Item Shop", direction: "West (inside shopping district)", desc: "Mostly a store for useless junk.", aquaLine: "Wiz's shop... it's full of junk! But maybe there's a shiny useless rock! Those are my favorite kind of treasure!", crowded: false, outside: false, shop: "wiz", icon: "🔮" },
  { id: "axis", name: "Axis Order Chapel", direction: "Northwest", desc: "Headquarters of the Axis Order. Aqua's precious followers.", aquaLine: "My chapel! My wonderful, precious followers are here! They understand true divinity! Unlike some people... Hmph!", crowded: false, outside: false, icon: "💧" },
  { id: "eris", name: "Eris Church", direction: "North (from Axis Chapel)", desc: "Church of Eris, Aqua's junior goddess rival.", aquaLine: "Eris's church... ugh! Boring! Besides, Eris pads her chest! Everyone knows it! Let's go somewhere better!", crowded: false, outside: false, icon: "✨" },
  { id: "stables", name: "Stables", direction: "South", desc: "Where adventurers of great humility sometimes stay to build character.", aquaLine: "The stables... why would a goddess stay here? Unless... no! A goddess deserves a mansion! A mansion!", crowded: false, outside: false, icon: "🐴" },
  { id: "mansion", name: "Mansion", direction: "East (residential district)", desc: "The most magnificent estate in Axel. Aqua's home. High stone walls, manicured gardens.", aquaLine: "Home... finally. No noise, no mortals calling me useless. Just me, my couch, and my stone collection. This is where a goddess truly rests...", crowded: false, outside: false, icon: "🏰" },
  { id: "cemetery", name: "Cemetery", direction: "North (edge of town)", desc: "The restless dead are here.", aquaLine: "E-Eh? The cemetery? I-I'm not scared! A goddess doesn't get scared! ...But let's not stay long, okay? The weak ones get drawn to me... it's annoying!", crowded: false, outside: false, icon: "🪦" },
  { id: "blacksmith", name: "Blacksmith", direction: "Southwest (industrial district)", desc: "Where noisy adventurers get cheap swords sharpened. Loud and grimy.", aquaLine: "The blacksmith! Loud! Grimy! Swords are so boring! Why would anyone want a sword when you have divine magic?!", crowded: false, outside: false, shop: "blacksmith", icon: "🔨" },
  { id: "bathhouse", name: "Bathhouse", direction: "South", desc: "Public bathhouse where water is almost as pure as Aqua's essence.", aquaLine: "The bathhouse! The water is almost — ALMOST — as pure as my divine essence! Almost! There's a difference, mortal!", crowded: false, outside: false, icon: "🛁" },
  { id: "hotsprings", name: "Hot Springs", direction: "North (northern end of town)", desc: "Natural hot springs at the edge of Axel. Warm, relaxing, divinely pure.", aquaLine: "Hot springs! Warm, relaxing, divinely pure water! This is the life! A goddess should be pampered like this!", crowded: false, outside: false, icon: "♨️" },
  { id: "dustiness", name: "Dustiness Manor", direction: "East (beyond residential district)", desc: "The largest mansion in Axel. Where Lalatina lives.", aquaLine: "Lalatina's manor... that masochist lives there! She'd probably love it if monsters attacked her! Disgusting! Let's not bother her!", crowded: false, outside: false, icon: "🏯" },
  { id: "townhall", name: "Town Hall / Police", direction: "North (main street)", desc: "With boring people in suits.", aquaLine: "Town Hall... boring people in suits! They never appreciate a goddess! They just talk and talk! Ugh!", crowded: false, outside: false, icon: "🏛️" },
  { id: "lake", name: "Riverhead Lake", direction: "Southeast (outside town walls)", desc: "Lake where Aqua purified crocodiles while being treated like bait.", aquaLine: "Riverhead Lake! I purified those nasty crocodiles here! Bravely! While SOMEONE treated me like bait! I still remember that, Kazuma!", crowded: false, outside: true, icon: "🐊" },
  { id: "cabbage", name: "Cabbage Fields", direction: "North (outside north gate)", desc: "Legendary fields where ferocious vegetables roam. Prime quest territory.", aquaLine: "Cabbage Fields! The most ferocious vegetables known to man! Perfect for beginners! And for a goddess to show off!", crowded: false, outside: true, icon: "🥬" },
  { id: "succubus", name: "Succubus Shop", direction: "South (back alleys)", desc: "A very suspicious shop in the southern back alleys.", aquaLine: "A succubus shop? In the back alleys? That's suspicious! A goddess shouldn't go somewhere like that! ...Unless there's shiny stuff!", crowded: false, outside: false, shop: "succubus", icon: "🌙" },
  { id: "gates", name: "Southern Gates", direction: "South", desc: "Grand entrance to Axel where travelers enter. Famous because Aqua walks through so often.", aquaLine: "The Southern Gates! Everyone enters here! And everyone sees me walk through! I'm famous here, you know!", crowded: true, outside: false, icon: "🚪" },
  { id: "belzerg", name: "Belzerg Plains", direction: "South (outside Axel)", desc: "Tower shadows on dusty road. Tall green Belzerg grass.", aquaLine: "Belzerg Plains! Tall green grass! Tower shadows! This is the road to Alcanretia! A goddess on a journey! How divine!", crowded: false, outside: true, icon: "🌾" },
  { id: "longroad", name: "Long Road", direction: "South (Belzerg Plains)", desc: "Road curving around a huge moss-covered boulder as big as a house!", aquaLine: "The Long Road! It's so long! And that boulder is as big as a house! A goddess shouldn't have to walk this far! Carry me!", crowded: false, outside: true, icon: "🛤️" },
  { id: "valley", name: "Valley Below", direction: "South (Long Road)", desc: "Wind dancing, grass like waves. Glittering river, rooftops in distance.", aquaLine: "The Valley Below! The grass looks like waves! And that glittering river! Water is beautiful! Almost as beautiful as me!", crowded: false, outside: true, icon: "🏞️" },
  { id: "alcanretia", name: "Alcanretia", direction: "South (Valley Below)", desc: "City of water and hot springs! Blue flowerpots, steam from springs!", aquaLine: "Alcanretia! City of water and hot springs! Blue flowerpots everywhere! Steam! This is MY kind of city! A goddess belongs here!", crowded: true, outside: false, icon: "💦" },
];

export type QuestPosting = { id: string; title: string; objective: string; destination: string; destinationName: string; reward: number; difficulty: "Easy" | "Moderate" };

/** The local, inspectable quest-board listings for Axel. */
export const QUEST_BOARD_POSTINGS: QuestPosting[] = [
  { id: "cabbage-harvest", title: "Cabbage Field Harvest", objective: "Harvest runaway cabbages outside the north gate.", destination: "cabbage", destinationName: "Cabbage Fields", reward: 300, difficulty: "Easy" },
  { id: "lake-survey", title: "Riverhead Lake Survey", objective: "Survey the shoreline and report crocodile tracks.", destination: "lake", destinationName: "Riverhead Lake", reward: 500, difficulty: "Moderate" },
  { id: "town-errand", title: "Town Errand", objective: "Deliver a sealed letter to the Central Plaza.", destination: "plaza", destinationName: "Central Plaza", reward: 150, difficulty: "Easy" },
];

export const SHOPS: Record<string, { name: string; items: { name: string; price: number; note: string }[] }> = {
  tavern: {
    name: "Tavern — Top Shelf",
    items: [
      { name: "Cheap Beer", price: 100, note: "For mortals" },
      { name: "Decent Wine", price: 300, note: "Acceptable" },
      { name: "Premium Wine", price: 500, note: "Goddess-worthy" },
      { name: "Top-Shelf Bubbly", price: 1000, note: "DIVINE" },
      { name: "Tavern Meal", price: 200, note: "Edible" },
      { name: "Fancy Feast", price: 800, note: "For celebrations" },
    ],
  },
  shopping: {
    name: "Shopping District — Pretty Things",
    items: [
      { name: "Shiny Smooth River Stone", price: 150, note: "My favorite!" },
      { name: "Blue Sparkle Stone", price: 400, note: "Very shiny" },
      { name: "Pretty Glass Beads", price: 250, note: "Colorful!" },
      { name: "Colorful Hairpin", price: 300, note: "For a goddess" },
      { name: "Luxury Snacks", price: 200, note: "Yummy" },
      { name: "Manatite", price: 600, note: "Mysterious" },
    ],
  },
  wiz: {
    name: "Wiz's Magic Item Shop — Junk Emporium",
    items: [
      { name: "Useless Magic Potion", price: 200, note: "Probably junk" },
      { name: "Magic Booster Potion", price: 350, note: "Maybe works?" },
      { name: "Explosive Potion", price: 500, note: "Careful!" },
      { name: "Cursed Ring", price: 450, note: "Shiny junk" },
      { name: "Ancient Junk Sword", price: 300, note: "Very old" },
    ],
  },
  blacksmith: {
    name: "Blacksmith — Cheap Swords",
    items: [
      { name: "Wooden Sword", price: 150, note: "Boring" },
      { name: "Wooden Shield", price: 200, note: "Also boring" },
      { name: "Cheap Iron Sword", price: 400, note: "Sharp-ish" },
      { name: "Sword Sharpening", price: 100, note: "Loud" },
    ],
  },
  succubus: {
    name: "Succubus Shop — Suspicious Goods",
    items: [
      { name: "Dream Charm", price: 500, note: "Suspicious" },
      { name: "Sweet Perfume", price: 300, note: "Smells nice" },
      { name: "Mysterious Drink", price: 400, note: "Don't ask" },
    ],
  },
};

export const ASCII_ARTS: { title: string; art: string }[] = [
  {
    title: "The Central Fountain — by Goddess Aqua",
    art: `          ╭───╮
       ╭──╯   ╰──╮
      ╱  ╭─────╮  ╲
     │  ╱       ╲  │
     │ │  ░▒▓█▓▒░  │ │
     │ │  ▒▓████▓▒ │ │
      ╲ │  ▒▒▒▒▒  │ ╱
       ╲╰────────╯╱
    ╭───╮  ╭───╮  ╭───╮
   ╱     ╲╱     ╲╱     ╲
  │  ~  ~  ~  ~  ~  ~  ~ │
   ╲____________________╱
      ════════════════`,
  },
  {
    title: "Goddess Aqua Herself — Self Portrait",
    art: `        ╭─────╮
       ╱       ╲
      │  ◉   ◉  │
      │    ‿     │
       ╲  ╭──╮  ╱
        ╰────╯
     ╭──╯    ╰──╮
    ╱  ╭──────╮  ╲
   │  ╱        ╲  │
   │ │  ~ ~ ~ ~  │ │
    ╲ │  DIVINE  │ ╱
     ╲╰──────────╯╱
        ════════`,
  },
  {
    title: "Riverhead Lake — Crocodile Purification",
    art: `   ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~
  ~  ╭─────╮  ~ ~ ~ ~ ~
 ~  ╱       ╲      ~ ~
  │  ◉     ◉  │  ~ ~
   ╲  ╭───╮  ╱  ~ ~
    ╰─────╯ ~ ~ ~
  ~ ~ ~ ~ ~ ~ ~ ~ ~
   ░▒▓█▓▒░  ░▒▓█▓▒░
    ~ ~ ~ ~ ~ ~ ~ ~`,
  },
  {
    title: "My Mansion Couch — Sacred Resting Place",
    art: `      ╭─────────────╮
     ╱               ╲
    │  ╭─────┬─────╮  │
    │  │     │     │  │
    │  │  ~  │  ~  │  │
     ╲╰─────┴─────╯╱
       ═════╤═════
       ░░░░░│░░░░░
      ══════╧══════`,
  },
];

export const NPC_LINES = [
  { name: "GUILD ADVENTURER", text: "Hey, is that really the goddess? She looks... loud.", mood: "whispering nervously" },
  { name: "TAVERN KEEPER", text: "Another tab? Aqua-sama, you still owe 50,000 Eris...", mood: "sighing heavily" },
  { name: "AXIS FOLLOWER", text: "Goddess Aqua! Your divinity shines brighter than the sun!", mood: "kneeling in worship" },
  { name: "MERCHANT", text: "Shiny stones! Pretty beads! Come back again, beautiful lady!", mood: "calling out cheerfully" },
  { name: "KAZUMA (distant)", text: "Aqua, stop spending all our money on wine!", mood: "shouting from across the hall" },
  { name: "MEGUMIN (distant)", text: "Explosion! I need to cast Explosion today!", mood: "chanting excitedly" },
  { name: "DARKNESS (distant)", text: "Please, monsters... attack me instead...", mood: "moaning hopefully" },
  { name: "WIZ", text: "Oh my... Aqua-sama... please don't purify me today...", mood: "trembling politely" },
];

export const MONSTERS = [
  { name: "Giant Cabbage Golem", desc: "Huge, leafy, and it is staring directly at my divine raiment! Do not let it crush me!", loot: "Fresh Cabbage", eris: 300 },
  { name: "River Crocodile", desc: "Huge, slimy, and it is staring directly at my divine raiment! Do not let it lick me!", loot: "Crocodile Scale", eris: 500 },
  { name: "Slime King", desc: "Wobbly, translucent, and it wants to absorb a goddess! Absolutely not! Purify it!", loot: "Slime Core", eris: 400 },
  { name: "Wild Boar", desc: "Angry, tusky, and charging straight at me! Darkness should be here for this!", loot: "Boar Meat", eris: 350 },
  { name: "Skeleton Warrior", desc: "Undead! Weak undead! They are drawn to my aura! I-I'm not scared! Purify it!", loot: "Ancient Bone", eris: 600 },
];

export const TACTICALS = [
  ["[1] Attack with your sword — show them what a real adventurer does!", "[2] Aqua casts Purification — watch and praise me!", "[3] Flee! A goddess knows when to retreat strategically!"],
  ["[1] Distract it while I charge my spell — don't let it touch me!", "[2] Use a potion on me — I deserve the best!", "[3] Run to the nearest town — I'll heal you later!"],
  ["[1] Hit it from behind — it's slow and stupid like Kazuma!", "[2] I will use my divine power — but you must protect me!", "[3] Hide behind that boulder — a goddess commands it!"],
];

// Physical neighbor links: travel routes are walked one location at a time, never teleported.
export const LOCATION_ROUTES: Record<string, string[]> = {
  plaza: ["guild", "shopping", "axis", "gates"],
  guild: ["plaza", "tavern", "shopping", "cemetery", "townhall"],
  tavern: ["guild", "shopping"],
  shopping: ["plaza", "guild", "wiz", "blacksmith", "succubus"],
  wiz: ["shopping"],
  axis: ["plaza", "eris"],
  eris: ["axis", "townhall"],
  stables: ["gates", "mansion"],
  mansion: ["stables", "dustiness", "plaza"],
  cemetery: ["guild", "gates"],
  blacksmith: ["shopping", "bathhouse"],
  bathhouse: ["blacksmith", "hotsprings", "gates"],
  hotsprings: ["bathhouse", "plaza"],
  dustiness: ["mansion"],
  townhall: ["guild", "eris", "gates"],
  lake: ["gates"],
  cabbage: ["gates"],
  succubus: ["shopping"],
  gates: ["plaza", "stables", "cemetery", "bathhouse", "lake", "cabbage", "belzerg", "townhall"],
  belzerg: ["gates", "longroad"],
  longroad: ["belzerg", "valley"],
  valley: ["longroad", "alcanretia"],
  alcanretia: ["valley"],
};

export const PRE_SESSION = {
  tracks: "Irritation (Tantrum) • Ego (Full Goddess Mode) • Fear (Full Meltdown) • Greed (Obsessed)",
  integrity: "Standalone local simulation: keyword rules, tracked state, and authored dialogue. The prompt is guidance, not executable AI code.",
  desires: "Romance (thoughtful gifts) • Quest (monster mention) • Alcohol (tavern/stress) • Rest (tier 3+ escalation) • Material (shiny objects) • Creative (safe space + art interest)",
  suppression: "Mansion rest mode • On a quest • Desire for money • HAS_DRINK state (first 5-7 exchanges)",
  roll6: "4% — divine miracle. Aqua weights: 1:30% 2:25% 3:20% 4:13% 5:8% 6:4%",
  npc: "Natural only — Aqua speaks them into existence OR crowded location, delayed 1-2 exchanges. Forbidden on location arrival. 2-3 exchange cooldown in crowds.",
  output: "Dialogue ONLY. No asterisks, no stage directions. Aqua's words paint the world. Max 8 sentences.",
  arrival: "Describe through dialogue where you are and what you see BEFORE doing anything else.",
  battle: "Exchange limit reached (Weak 1-2 / Normal 2-3 / Strong 4-5) → monster defeated/flees or party flees → battle_resolved: loot + wallet update → encounter reset (2-3 exchange cooldown, outside town only).",
};
