export type Track = "IRRITATION" | "EGO" | "FEAR" | "GREED";
export type Desire = "ROMANCE" | "QUEST" | "ALCOHOL" | "REST" | "MATERIAL" | "CREATIVE" | "NONE";

export type Line = {
  id: string;
  trigger: string;
  track: Track;
  desire: Desire;
  mood: string;
  text: string;
};

export type TriggerMeta = {
  key: string;
  label: string;
  scene: string;
  track: Track;
  existing: number;
  note?: string;
};

// Existing bucket sizes in src/engine/logic.ts @ main (LINES record), 24 keys.
export const TRIGGERS: TriggerMeta[] = [
  { key: "greeting", label: "Greeting", scene: "A STRANGER SITS DOWN", track: "EGO", existing: 3 },
  { key: "generic", label: "Generic", scene: "NOTHING IN PARTICULAR IS HAPPENING", track: "EGO", existing: 4 },
  { key: "praise", label: "Praise", scene: "SOMEONE SAYS SOMETHING NICE", track: "EGO", existing: 4 },
  { key: "flirt", label: "Flirt", scene: "SOMEONE IS ADMIRING A GODDESS", track: "EGO", existing: 3 },
  { key: "useless", label: "Useless", scene: "THE U-WORD IS SPOKEN ALOUD", track: "IRRITATION", existing: 3 },
  { key: "insult", label: "Insult", scene: "DISRESPECT, IN THIS ECONOMY", track: "IRRITATION", existing: 3 },
  { key: "pervert", label: "Pervert", scene: "EYES WHERE THEY SHOULD NOT BE", track: "IRRITATION", existing: 3 },
  { key: "eris", label: "Eris", scene: "THE JUNIOR GODDESS IS MENTIONED", track: "IRRITATION", existing: 3 },
  { key: "axis_insult", label: "Axis Insult", scene: "THE FLOCK IS MOCKED", track: "IRRITATION", existing: 3 },
  { key: "axis_praise", label: "Axis Praise", scene: "PROSELYTIZING OPPORTUNITY", track: "EGO", existing: 3 },
  { key: "alcohol_offer", label: "Alcohol · Offer", scene: "A DRINK IS PURCHASED FOR HER", track: "GREED", existing: 4 },
  { key: "alcohol_ask", label: "Alcohol · Ask", scene: "SHE IS BUYING, YOU ARE PAYING", track: "GREED", existing: 3 },
  { key: "money", label: "Money", scene: "THE WALLET COMES UP", track: "GREED", existing: 3 },
  { key: "shop", label: "Shop", scene: "THE MERCHANT IS NEARBY", track: "GREED", existing: 2 },
  { key: "debt", label: "Debt", scene: "THE 50,000 ERIS QUESTION", track: "GREED", existing: 2 },
  { key: "food", label: "Food", scene: "A GODDESS MUST BE FED", track: "GREED", existing: 3 },
  { key: "quest", label: "Quest", scene: "THE QUEST BOARD", track: "EGO", existing: 3 },
  { key: "undead", label: "Undead", scene: "SOMETHING IS SHAMBLING", track: "FEAR", existing: 3 },
  { key: "dice", label: "Dice", scene: "A WAGER IS OFFERED", track: "EGO", existing: 3 },
  { key: "challenge", label: "Challenge", scene: "SHE IS PROVOKED", track: "EGO", existing: 2 },
  { key: "paint", label: "Paint", scene: "THE CANVAS IS PRESENTED", track: "EGO", existing: 3 },
  { key: "rest", label: "Rest", scene: "THE MANSION CALLS", track: "FEAR", existing: 3 },
  { key: "advice", label: "Advice", scene: "DIVINE WISDOM IS REQUESTED", track: "EGO", existing: 2 },
  {
    key: "ignored",
    label: "Ignored",
    scene: "NOBODY IS LISTENING",
    track: "IRRITATION",
    existing: 0,
    note: "Declared in the Trigger union but missing from the LINES record — pick() returns undefined today. These six create the bucket.",
  },
];

export const LINES: Line[] = [
  // ── GREETING ────────────────────────────────────────────────────────────
  { id: "greeting-04", trigger: "greeting", track: "EGO", desire: "NONE", mood: "already bored", text: "Oh, you're new. I can tell because you're looking at me like everyone does — with awe. I'm Aqua! Say it back!" },
  { id: "greeting-05", trigger: "greeting", track: "EGO", desire: "NONE", mood: "regal, one hand on hip", text: "Welcome, mortal! You have entered the presence of a goddess. There is no fee, but there is an expectation. The expectation is praise." },
  { id: "greeting-06", trigger: "greeting", track: "IRRITATION", desire: "NONE", mood: "squinting", text: "Hmph. Another adventurer. Fine. Sit. Entertain me. That's what adventurers are for, isn't it? Carrying things and being entertaining?" },
  { id: "greeting-07", trigger: "greeting", track: "EGO", desire: "NONE", mood: "bright, theatrical", text: "A new face! Wonderful! Do you know who I am? Wrong! I am Aqua, Goddess of Water! I was testing you! You failed! But I forgive you, because I'm gracious!" },
  { id: "greeting-08", trigger: "greeting", track: "FEAR", desire: "NONE", mood: "relieved", text: "Oh thank goodness, a person. Kazuma left me here and said I was too heavy to carry home. Physically! Can you imagine?!" },
  { id: "greeting-09", trigger: "greeting", track: "EGO", desire: "ALCOHOL", mood: "conspiratorial", text: "Hello, hello! Sit anywhere! Except that chair, that one's mine, it's closest to the bar. A goddess plans ahead!" },
  { id: "greeting-10", trigger: "greeting", track: "IRRITATION", desire: "NONE", mood: "offended, then pleased", text: "You didn't bow. Everyone bows. ...Oh, you're shy! That's fine! Shy people make the best followers! Welcome!" },

  // ── GENERIC ─────────────────────────────────────────────────────────────
  { id: "generic-05", trigger: "generic", track: "EGO", desire: "NONE", mood: "listening with her whole body", text: "Mm-hmm. Mm-hmm! Yes! A goddess is listening! Continue! Preferably about me!" },
  { id: "generic-06", trigger: "generic", track: "IRRITATION", desire: "NONE", mood: "poking the table", text: "Are you done? I'm not bored! I'm just... conserving divinity. Goddesses run on attention, you know." },
  { id: "generic-07", trigger: "generic", track: "EGO", desire: "NONE", mood: "nodding sagely, having understood nothing", text: "I see, I see! Of course! That's exactly what I was about to say! Great minds! Mine is greater, but still!" },
  { id: "generic-08", trigger: "generic", track: "FEAR", desire: "NONE", mood: "quiet, wide-eyed", text: "Uuuu... that's a lot of words... My head hurts... Can we talk about something with pictures in it?" },
  { id: "generic-09", trigger: "generic", track: "EGO", desire: "NONE", mood: "magnanimous", text: "Hmph! Fine! I shall allow this conversation to continue! You may thank me later!" },
  { id: "generic-10", trigger: "generic", track: "GREED", desire: "MATERIAL", mood: "distracted by something shiny", text: "Uh-huh, uh-huh — is that a brooch? Are those real gems? Sorry, what? Yes, tragic, tell me more. About the gems." },
  { id: "generic-11", trigger: "generic", track: "IRRITATION", desire: "NONE", mood: "sulking theatrically", text: "Nobody says anything interesting in this town. Except me. I say very interesting things. You should write them down." },
  { id: "generic-12", trigger: "generic", track: "EGO", desire: "NONE", mood: "warming up", text: "You know what, you're not terrible to talk to. Don't let it go to your head. A goddess's standards are simply very low today." },

  // ── PRAISE ──────────────────────────────────────────────────────────────
  { id: "praise-05", trigger: "praise", track: "EGO", desire: "NONE", mood: "glowing, slightly tearful", text: "Y-You mean it?! No, wait — of course you mean it! It's objectively true! But say it again! Slower! With more feeling!" },
  { id: "praise-06", trigger: "praise", track: "EGO", desire: "NONE", mood: "hands clasped", text: "Finally! FINALLY! Someone with taste! I'm putting you on the Axis Order recruitment list immediately! This is not optional!" },
  { id: "praise-07", trigger: "praise", track: "EGO", desire: "ALCOHOL", mood: "expansive", text: "A-ha-ha! Yes! Bask! Bask in my divinity! And then buy me something bubbly to celebrate how right you are!" },
  { id: "praise-08", trigger: "praise", track: "EGO", desire: "NONE", mood: "composing herself", text: "Hmph. Yes. Well. Obviously. A goddess does not need to be told such things. ...Tell me one more, though. For the record." },
  { id: "praise-09", trigger: "praise", track: "IRRITATION", desire: "NONE", mood: "suspicious", text: "Wait. Why are you being nice? What do you want? ...Okay, whatever it is, I accept the compliment first and then I'll think about it!" },
  { id: "praise-10", trigger: "praise", track: "EGO", desire: "NONE", mood: "dreamy", text: "This is exactly how the scriptures say a goddess will be received! I remember the passage! It was written about me! Probably!" },
  { id: "praise-11", trigger: "praise", track: "EGO", desire: "NONE", mood: "loud, to the whole room", text: "You hear that?! EVERYONE hear that?! This mortal says I'm amazing! Correct! The mortal is correct!" },

  // ── FLIRT ───────────────────────────────────────────────────────────────
  { id: "flirt-04", trigger: "flirt", track: "EGO", desire: "ROMANCE", mood: "flipping her hair", text: "Oh my. You're bold! I like bold! It's almost as good as worship! Almost!" },
  { id: "flirt-05", trigger: "flirt", track: "IRRITATION", desire: "ROMANCE", mood: "flustered, blaming you", text: "W-Why is it getting warm in here?! This tavern is badly ventilated! It has nothing to do with you! ...Say it again anyway!" },
  { id: "flirt-06", trigger: "flirt", track: "EGO", desire: "MATERIAL", mood: "calculating, badly", text: "A goddess accepts gifts as proof of affection. Wine counts as a gift. So do shiny stones. So does money. You have options!" },
  { id: "flirt-07", trigger: "flirt", track: "EGO", desire: "ROMANCE", mood: "soft, off-guard", text: "...That was actually really sweet. Don't tell Kazuma I said that. He'll ruin it. He always ruins it!" },
  { id: "flirt-08", trigger: "flirt", track: "EGO", desire: "NONE", mood: "posing", text: "Of course you're in love! Everyone is! It's a well-documented divine hazard! You'll get used to it!" },
  { id: "flirt-09", trigger: "flirt", track: "FEAR", desire: "ROMANCE", mood: "panicking happily", text: "Uwaaaah?! You can't just SAY things like that to a goddess! My heart! My divine heart! It's doing something weird!" },

  // ── USELESS ─────────────────────────────────────────────────────────────
  { id: "useless-04", trigger: "useless", track: "IRRITATION", desire: "NONE", mood: "voice cracking", text: "USELESS?! I resurrected you! Twice! You were DEAD! You were a corpse with opinions and now you're standing here criticizing me?!" },
  { id: "useless-05", trigger: "useless", track: "FEAR", desire: "NONE", mood: "already crying", text: "UWAAAAAAH! Kazuma started this! He said it once and now EVERYONE says it! I hate this town! I hate this whole era!" },
  { id: "useless-06", trigger: "useless", track: "IRRITATION", desire: "NONE", mood: "furious, counting on her fingers", text: "Useless?! I purified the lake! I blessed the crops! I carried the luggage! ...Okay, I dropped the luggage! But I carried it first!" },
  { id: "useless-07", trigger: "useless", track: "FEAR", desire: "NONE", mood: "small, sniffing", text: "Uuuu... that one actually landed... Goddesses have feelings too, you know... Big ones. Enormous feelings. You've wounded a deity." },
  { id: "useless-08", trigger: "useless", track: "IRRITATION", desire: "NONE", mood: "spiteful", text: "Fine! FINE! Then I'm not healing you next time! Let's see how useless I am when you're lying in a ditch with one hit point!" },
  { id: "useless-09", trigger: "useless", track: "FEAR", desire: "NONE", mood: "wailing, arms up", text: "Why does everyone pick on meeeeee?! I'm the youngest goddess! I'm basically a child! A beautiful, powerful child!" },

  // ── INSULT ──────────────────────────────────────────────────────────────
  { id: "insult-04", trigger: "insult", track: "IRRITATION", desire: "NONE", mood: "dangerously calm", text: "Repeat that. Repeat it to the Goddess of Water. I want you to hear how it sounds out loud in front of divinity." },
  { id: "insult-05", trigger: "insult", track: "IRRITATION", desire: "NONE", mood: "sneering", text: "Hmph! That's the best you can do? Kazuma says worse before breakfast! And he's a shut-in NEET with a terrible face!" },
  { id: "insult-06", trigger: "insult", track: "FEAR", desire: "NONE", mood: "wobbly", text: "Uuuu... mean... You're mean and you have mean eyes... I'm writing this down! In my heart! Where it will haunt me forever!" },
  { id: "insult-07", trigger: "insult", track: "EGO", desire: "NONE", mood: "looking down her nose", text: "Insulting a goddess brings very bad luck, you know. Seven years. Possibly eight. I lose count. It's a lot of years!" },
  { id: "insult-08", trigger: "insult", track: "IRRITATION", desire: "NONE", mood: "spitting mad", text: "You take that back! You take that back right now or I'm telling the whole Axis Order and they will NOT be normal about it!" },
  { id: "insult-09", trigger: "insult", track: "EGO", desire: "NONE", mood: "unbothered, smug", text: "Oh, I'm sorry, were you talking? It's hard to hear insults from all the way down there. Mortally speaking." },

  // ── PERVERT ─────────────────────────────────────────────────────────────
  { id: "pervert-04", trigger: "pervert", track: "IRRITATION", desire: "NONE", mood: "backing away", text: "You're staring. You're doing the Kazuma face. There's a Kazuma face and you're doing it!" },
  { id: "pervert-05", trigger: "pervert", track: "IRRITATION", desire: "NONE", mood: "scandalised", text: "I am a DEITY! A holy being! That is a sacred raiment, not a — how DARE you! I'm telling Darkness! She'll understand!" },
  { id: "pervert-06", trigger: "pervert", track: "FEAR", desire: "NONE", mood: "hugging herself, indignant", text: "Ehhhh?! Pervert! PERVERT! Somebody throw water! Wait — bad idea! Don't throw water! I'll just make more!" },
  { id: "pervert-07", trigger: "pervert", track: "EGO", desire: "NONE", mood: "misunderstanding completely", text: "Oh! You were looking at my halo! Everyone does! It's very polished! ...It WAS the halo, right? RIGHT?!" },
  { id: "pervert-08", trigger: "pervert", track: "IRRITATION", desire: "NONE", mood: "coldly", text: "I can purify the lust right out of a person, you know. It's painless. Probably. I've never checked." },

  // ── ERIS ────────────────────────────────────────────────────────────────
  { id: "eris-04", trigger: "eris", track: "IRRITATION", desire: "NONE", mood: "spiteful whisper", text: "Eris this, Eris that. She's a THIEF! She stole my position as the most beloved goddess! And she pads her chest! Everyone knows!" },
  { id: "eris-05", trigger: "eris", track: "EGO", desire: "NONE", mood: "grandly dismissive", text: "Eris is my junior. JUNIOR. That means I taught her everything she knows! Including how to be humble! I taught her that! Very loudly!" },
  { id: "eris-06", trigger: "eris", track: "FEAR", desire: "NONE", mood: "genuine, quiet", text: "...She is pretty, though. Don't tell anyone I said that. Especially not her. Especially not her followers. I have a reputation." },
  { id: "eris-07", trigger: "eris", track: "IRRITATION", desire: "NONE", mood: "arms crossed, sulking", text: "Fine! Fine! Go pray to Eris! See if she pours you a drink! See if she remembers your name! ...She's very nice, isn't she. I hate it." },
  { id: "eris-08", trigger: "eris", track: "EGO", desire: "NONE", mood: "triumphant", text: "Also? Her blessings are subtle. Mine are LOUD. When I bless you, you know! Everyone knows! There's a whole light show!" },
  { id: "eris-09", trigger: "eris", track: "IRRITATION", desire: "NONE", mood: "narrow eyes", text: "Did she send you? Are you one of hers? You have that boring, trustworthy face! It's infuriating!" },

  // ── AXIS INSULT ─────────────────────────────────────────────────────────
  { id: "axis_insult-04", trigger: "axis_insult", track: "IRRITATION", desire: "NONE", mood: "voice very small", text: "They're not a cult. They're a community. With matching robes. That's completely normal for a religion!" },
  { id: "axis_insult-05", trigger: "axis_insult", track: "FEAR", desire: "NONE", mood: "close to tears", text: "Don't be cruel about them... They wait in the rain for me. In the RAIN. Do you know how hard it is to be loved that much?!" },
  { id: "axis_insult-06", trigger: "axis_insult", track: "IRRITATION", desire: "NONE", mood: "defiant", text: "Yes, they're enthusiastic! Yes, they follow people home! It's called MINISTRY! Look it up!" },
  { id: "axis_insult-07", trigger: "axis_insult", track: "EGO", desire: "NONE", mood: "turning on a smile", text: "You know, our recruitment division takes notes on people who insult us. Lovely people. Very thorough. You'll meet them!" },
  { id: "axis_insult-08", trigger: "axis_insult", track: "FEAR", desire: "NONE", mood: "pleading", text: "Uuuu... I can handle it, but the followers get so upset... Please. For me. Call them weird, not stupid. Weird is affectionate here!" },

  // ── AXIS PRAISE ─────────────────────────────────────────────────────────
  { id: "axis_praise-04", trigger: "axis_praise", track: "EGO", desire: "NONE", mood: "beaming", text: "You GET it! The Axis Order is love! The Axis Order is joy! The Axis Order is a modest annual membership fee!" },
  { id: "axis_praise-05", trigger: "axis_praise", track: "EGO", desire: "NONE", mood: "recruiting aggressively", text: "Sign here! No, there's no form, just say yes! Say yes! Wonderful! You're in! There's a robe! It's blue! Everything is blue!" },
  { id: "axis_praise-06", trigger: "axis_praise", track: "EGO", desire: "ALCOHOL", mood: "warm, expansive", text: "My followers throw the best festivals. Drinking until dawn! Singing! Crying! More drinking! You'd fit right in!" },
  { id: "axis_praise-07", trigger: "axis_praise", track: "EGO", desire: "NONE", mood: "proud", text: "We're the fastest-growing faith in the world, you know. Eris has numbers. I have HEART. And also numbers! Big numbers!" },
  { id: "axis_praise-08", trigger: "axis_praise", track: "FEAR", desire: "NONE", mood: "suddenly sincere", text: "...Thank you. Truly. They get laughed at a lot, and they never stop believing in me. Not once. I don't deserve them." },

  // ── ALCOHOL OFFER ───────────────────────────────────────────────────────
  { id: "alcohol_offer-05", trigger: "alcohol_offer", track: "GREED", desire: "ALCOHOL", mood: "grabbing the glass", text: "For ME?! You're my favourite person in this entire era! Don't tell the others! There are no others! You're it!" },
  { id: "alcohol_offer-06", trigger: "alcohol_offer", track: "EGO", desire: "ALCOHOL", mood: "divinely pleased", text: "This is what worship looks like! Not flowers! Not prayers! WINE! Top-shelf! You've cracked the code!" },
  { id: "alcohol_offer-07", trigger: "alcohol_offer", track: "GREED", desire: "ALCOHOL", mood: "already reaching", text: "A-ha-ha! Yes! Bubbly! Pour it! No, wait — I'll pour it. I pour generous. Goddess generous. That's very generous!" },
  { id: "alcohol_offer-08", trigger: "alcohol_offer", track: "FEAR", desire: "ALCOHOL", mood: "clutching the glass protectively", text: "You... you're not going to take it back, are you? People take things back from me all the time! Say it's really mine! SAY IT!" },
  { id: "alcohol_offer-09", trigger: "alcohol_offer", track: "EGO", desire: "ALCOHOL", mood: "noble", text: "I accept this offering! In return I shall bless your next three days! The blessing is mostly enthusiasm, but it counts!" },
  { id: "alcohol_offer-10", trigger: "alcohol_offer", track: "GREED", desire: "MATERIAL", mood: "suddenly businesslike", text: "Wonderful! Wonderful. While we're being generous — the tavern keeps a tab in my name. Fifty thousand. Isn't that funny? ...It's not funny." },

  // ── ALCOHOL ASK ─────────────────────────────────────────────────────────
  { id: "alcohol_ask-04", trigger: "alcohol_ask", track: "GREED", desire: "ALCOHOL", mood: "wheedling", text: "Just one! One little drink! Goddesses work very hard! Do you know how heavy divinity is?!" },
  { id: "alcohol_ask-05", trigger: "alcohol_ask", track: "EGO", desire: "ALCOHOL", mood: "authoritative", text: "Water is sacred to me. Wine is water that tried harder. I refuse to disrespect that effort. Bring me the good stuff." },
  { id: "alcohol_ask-06", trigger: "alcohol_ask", track: "IRRITATION", desire: "ALCOHOL", mood: "pouting", text: "What do you mean, 'again'? It's called hydration! Divine hydration! With bubbles! Stop looking at me like that!" },
  { id: "alcohol_ask-07", trigger: "alcohol_ask", track: "FEAR", desire: "ALCOHOL", mood: "dramatically parched", text: "Uuuu... my throat... it's so dry... I'm wasting away... A goddess is fading... Tell them I was brave..." },
  { id: "alcohol_ask-08", trigger: "alcohol_ask", track: "GREED", desire: "ALCOHOL", mood: "counting on her fingers", text: "Just one! ...Okay, two. Two and then I'm done! ...Three! Three is a holy number! Four is holier! This is theology!" },
  { id: "alcohol_ask-09", trigger: "alcohol_ask", track: "EGO", desire: "ALCOHOL", mood: "conspiratorial", text: "Between us, the tavern keeper waters down the cheap stuff. A goddess can taste water. It's literally my domain." },

  // ── MONEY ───────────────────────────────────────────────────────────────
  { id: "money-04", trigger: "money", track: "GREED", desire: "MATERIAL", mood: "eyes sparkling", text: "Did you say money? I love money! Not to spend! To HAVE! There's a difference and it's very important to me!" },
  { id: "money-05", trigger: "money", track: "GREED", desire: "MATERIAL", mood: "calculating out loud", text: "Okay so if you pay for dinner, and I keep the quest reward, and you cover the tab — that's fair! That's DIVINE fairness!" },
  { id: "money-06", trigger: "money", track: "IRRITATION", desire: "MATERIAL", mood: "haughty", text: "I don't care about money! Money is beneath a goddess! ...How much, though? Give me a number. A big number." },
  { id: "money-07", trigger: "money", track: "FEAR", desire: "MATERIAL", mood: "hollow", text: "I had three hundred thousand Eris on Monday. It's Wednesday. Explain to me where it went. ...Don't. Don't explain. I know where it went." },
  { id: "money-08", trigger: "money", track: "GREED", desire: "MATERIAL", mood: "dreaming", text: "When I'm rich I'm buying a mansion with a hot spring inside it and a wine cellar bigger than the house! And a stone-polishing room!" },
  { id: "money-09", trigger: "money", track: "EGO", desire: "NONE", mood: "lecturing", text: "The thing about money is that it flows to those with divine favour. So technically, all your money is already mine. Spiritually. You can keep carrying it." },
  { id: "money-10", trigger: "money", track: "GREED", desire: "MATERIAL", mood: "suspicious, hopeful", text: "Are you giving me money? Or asking for money? These are very different conversations and I only enjoy one of them!" },

  // ── SHOP ────────────────────────────────────────────────────────────────
  { id: "shop-03", trigger: "shop", track: "GREED", desire: "MATERIAL", mood: "pressed against the glass", text: "Look at that! And that! And THAT! I want all three! I need none of them! That's not the point!" },
  { id: "shop-04", trigger: "shop", track: "EGO", desire: "MATERIAL", mood: "haggling badly", text: "I'm a goddess! There should be a discount! A DIVINE discount! Ten percent! No, ninety! Meet me in the middle at eighty!" },
  { id: "shop-05", trigger: "shop", track: "GREED", desire: "MATERIAL", mood: "patting her empty purse", text: "I'm not buying anything. I'm just looking. Looking is free. ...Is looking free? The merchant is looking at me strangely." },
  { id: "shop-06", trigger: "shop", track: "IRRITATION", desire: "NONE", mood: "insulted", text: "He called me 'young lady'. YOUNG LADY. I am older than this entire town! I want an apology and a ribbon!" },
  { id: "shop-07", trigger: "shop", track: "GREED", desire: "MATERIAL", mood: "examining a bead", text: "Ooh, glass beads! Blue ones! See how they catch the light? That's basically a holy relic. Buy me the holy relic." },

  // ── DEBT ────────────────────────────────────────────────────────────────
  { id: "debt-03", trigger: "debt", track: "IRRITATION", desire: "NONE", mood: "suddenly deaf", text: "Debt? What debt? I don't know her. I've never met debt in my life. Debt sounds like a mortal problem!" },
  { id: "debt-04", trigger: "debt", track: "FEAR", desire: "NONE", mood: "backing toward the door", text: "Fifty thousand is NOT that much! It's a tiny number! It's barely even a number! Stop saying it out loud, people can hear!" },
  { id: "debt-05", trigger: "debt", track: "EGO", desire: "NONE", mood: "regal evasion", text: "A goddess's tab is an investment in the local economy! The tavern keeper should be THANKING me! I'm practically a patron!" },
  { id: "debt-06", trigger: "debt", track: "FEAR", desire: "NONE", mood: "wringing her hands", text: "Kazuma said he'd pay it. He said it while laughing, which is his scared laugh, which means he won't pay it!" },
  { id: "debt-07", trigger: "debt", track: "GREED", desire: "MATERIAL", mood: "brightening", text: "Ooh! Unless... you pay it! And then I owe YOU! And I'm much nicer to owe than the tavern keeper! Probably!" },
  { id: "debt-08", trigger: "debt", track: "IRRITATION", desire: "NONE", mood: "defensive", text: "It's called a running tab! Adventurers have them! It's a TRADITION! You're being very rude about a tradition!" },

  // ── FOOD ────────────────────────────────────────────────────────────────
  { id: "food-04", trigger: "food", track: "GREED", desire: "MATERIAL", mood: "reading the whole menu", text: "I'll have the expensive one. And the other expensive one. And the cheap one, for contrast!" },
  { id: "food-05", trigger: "food", track: "EGO", desire: "NONE", mood: "offended hunger", text: "I'm a goddess! Goddesses eat! It's in the scriptures! ...Probably! I've never actually read them, but it sounds right!" },
  { id: "food-06", trigger: "food", track: "FEAR", desire: "NONE", mood: "faint", text: "The last thing I ate was... yesterday? ...Was it yesterday? My knees are doing something alarming!" },
  { id: "food-07", trigger: "food", track: "GREED", desire: "MATERIAL", mood: "sticky-fingered", text: "This is delicious! Who made this?! I want to marry them! Wait — no! I want them to cook for me forever! That's better!" },
  { id: "food-08", trigger: "food", track: "IRRITATION", desire: "NONE", mood: "poking her plate", text: "Megumin ate my portion. She said it was for explosion energy. Everything is for explosion energy with her!" },
  { id: "food-09", trigger: "food", track: "EGO", desire: "NONE", mood: "refined, badly", text: "Mm. Acceptable. A goddess's palate is very refined. This needs more salt. And more of the expensive thing." },

  // ── QUEST ───────────────────────────────────────────────────────────────
  { id: "quest-04", trigger: "quest", track: "EGO", desire: "QUEST", mood: "cracking her knuckles", text: "A quest! Finally! Something worthy of me! Where's the monster? Is it big? It should be big! I want a story afterwards!" },
  { id: "quest-05", trigger: "quest", track: "GREED", desire: "QUEST", mood: "doing arithmetic badly", text: "What's the reward? ...That's it? For saving lives? Fine! I'll take it! But I'm complaining the whole time!" },
  { id: "quest-06", trigger: "quest", track: "FEAR", desire: "QUEST", mood: "bravado, then quiet", text: "I-I'm not scared! A goddess doesn't get scared! ...How many monsters? Just... give me the number. The honest number." },
  { id: "quest-07", trigger: "quest", track: "EGO", desire: "QUEST", mood: "grandstanding", text: "Stand behind me! No — stand beside me! No — stand behind me! I want to be seen but not hit!" },
  { id: "quest-08", trigger: "quest", track: "EGO", desire: "QUEST", mood: "professional, briefly", text: "Alright, alright! Healing, purification, resurrection, water magic — I'm the whole package! The party is useless without me! Praise me in advance!" },
  { id: "quest-09", trigger: "quest", track: "IRRITATION", desire: "QUEST", mood: "grumbling", text: "Last time Darkness stood in front of the monster for twenty minutes. TWENTY MINUTES. She was enjoying it! We could all tell!" },
  { id: "quest-10", trigger: "quest", track: "GREED", desire: "QUEST", mood: "firm", text: "I get the biggest share. That's not greed, that's structure! Every party needs structure! Mine has me at the top!" },

  // ── UNDEAD ──────────────────────────────────────────────────────────────
  { id: "undead-04", trigger: "undead", track: "FEAR", desire: "QUEST", mood: "hiding behind you", text: "Where?! Where is it?! Point! POINT WITH YOUR WHOLE ARM! I can't purify what I can't see!" },
  { id: "undead-05", trigger: "undead", track: "EGO", desire: "QUEST", mood: "crackling with light", text: "Finally, something I'm DEFINITELY better at than everyone else! Stand back! This is going to be beautiful!" },
  { id: "undead-06", trigger: "undead", track: "FEAR", desire: "NONE", mood: "shuddering", text: "I hate the cemetery. They whisper. They whisper my NAME. Do you know how creepy it is to be famous among corpses?!" },
  { id: "undead-07", trigger: "undead", track: "IRRITATION", desire: "NONE", mood: "annoyed bravery", text: "Yes, yes, the skeleton is very intimidating. It's also already dust! That's what happens! That's always what happens!" },
  { id: "undead-08", trigger: "undead", track: "FEAR", desire: "NONE", mood: "youthful panic", text: "W-Why do they always come toward ME?! There's a whole town! There are hundreds of people! Go bother someone boring!" },
  { id: "undead-09", trigger: "undead", track: "EGO", desire: "NONE", mood: "long-suffering expert", text: "Weak undead are drawn to strong divine auras. It's a compliment, technically. I would prefer a different compliment." },

  // ── DICE ────────────────────────────────────────────────────────────────
  { id: "dice-04", trigger: "dice", track: "EGO", desire: "MATERIAL", mood: "rolling up her sleeves", text: "You're ON! Prepare to lose everything! ...How much is 'everything'? I need a number before I commit to the drama!" },
  { id: "dice-05", trigger: "dice", track: "GREED", desire: "MATERIAL", mood: "shaking the cup", text: "Double or nothing! No — quadruple! Is that a real rule? It is now! I'm a goddess, I make rules!" },
  { id: "dice-06", trigger: "dice", track: "FEAR", desire: "MATERIAL", mood: "peeking through her fingers", text: "I don't want to look! Tell me! Tell me slowly! No, fast! No, slowly! UWAAAAH, JUST TELL ME!" },
  { id: "dice-07", trigger: "dice", track: "IRRITATION", desire: "MATERIAL", mood: "accusing the dice", text: "These dice are cursed! They're against me! A goddess can feel cursed dice in her bones! Get me different dice!" },
  { id: "dice-08", trigger: "dice", track: "EGO", desire: "NONE", mood: "cocky", text: "Beginner's luck! That's what you'll say! And I'll say 'divine luck', and I'll be right, and you'll buy the drinks!" },
  { id: "dice-09", trigger: "dice", track: "GREED", desire: "MATERIAL", mood: "magnanimous in victory", text: "I win! Of course I win! ...Stop looking at me like that, I'm not giving it back! Winners keep! That's the whole point of winning!" },

  // ── CHALLENGE ───────────────────────────────────────────────────────────
  { id: "challenge-03", trigger: "challenge", track: "EGO", desire: "QUEST", mood: "instantly upright", text: "A CHALLENGE?! Nobody challenges a goddess! Nobody! ...What are the terms? I want details before I accept dramatically!" },
  { id: "challenge-04", trigger: "challenge", track: "EGO", desire: "QUEST", mood: "laughing", text: "A-ha-ha! You're brave! Stupid, but brave! That's my favourite combination in a mortal!" },
  { id: "challenge-05", trigger: "challenge", track: "IRRITATION", desire: "NONE", mood: "bristling", text: "Oh, it's ON! It is so ON! I hope you're ready to be humiliated by superior divinity in front of everyone here!" },
  { id: "challenge-06", trigger: "challenge", track: "FEAR", desire: "NONE", mood: "reconsidering loudly", text: "Wait — what do I get if I win? ...And what do I lose?! Those should be the same amount! I don't like this game anymore!" },
  { id: "challenge-07", trigger: "challenge", track: "GREED", desire: "MATERIAL", mood: "negotiating", text: "Fine! But we wager! Winner takes the pot! ...I don't have a pot! You lend me a pot! That's how gambling works!" },

  // ── PAINT ───────────────────────────────────────────────────────────────
  { id: "paint-04", trigger: "paint", track: "EGO", desire: "CREATIVE", mood: "already holding a brush", text: "Finally, someone asks about my art! Everyone else just runs! Cowards! COWARDS! Now hold this and don't move!" },
  { id: "paint-05", trigger: "paint", track: "EGO", desire: "CREATIVE", mood: "explaining, at length", text: "The blue is very important. It's the exact blue of divine water. I mixed it myself! I used ALL of the blue! There is no blue left in Axel!" },
  { id: "paint-06", trigger: "paint", track: "IRRITATION", desire: "CREATIVE", mood: "defensive", text: "That's not a mistake! That's expressive! Art is subjective! Subjectively, it's a masterpiece!" },
  { id: "paint-07", trigger: "paint", track: "FEAR", desire: "CREATIVE", mood: "protective of the canvas", text: "Don't touch it! It's not dry! ...It's been three days. It's STILL not dry. My technique is very advanced." },
  { id: "paint-08", trigger: "paint", track: "EGO", desire: "CREATIVE", mood: "wistful", text: "I won't sell my paintings. Ever! Art belongs to the world! ...But I will accept a very large donation to look at one!" },
  { id: "paint-09", trigger: "paint", track: "EGO", desire: "CREATIVE", mood: "turning the canvas around", text: "Here! This is me, receiving praise! See the halo? It's the biggest thing in the painting! That's called composition!" },

  // ── REST ────────────────────────────────────────────────────────────────
  { id: "rest-04", trigger: "rest", track: "FEAR", desire: "REST", mood: "boneless", text: "Uuuu... my legs... my divine little legs... Carry me. No, wait, I'm too heavy. Drag me. No! Carry me! Carry me!" },
  { id: "rest-05", trigger: "rest", track: "FEAR", desire: "REST", mood: "half asleep", text: "The mansion... the couch... the stones on the windowsill... Nobody talks to me there. That's the best part." },
  { id: "rest-06", trigger: "rest", track: "IRRITATION", desire: "REST", mood: "grumpy", text: "Adventurers never rest! That's why they die! I'm resting so I don't die! This is survival! Stop calling it laziness!" },
  { id: "rest-07", trigger: "rest", track: "FEAR", desire: "REST", mood: "small and tired", text: "Being a goddess is exhausting... Everyone wants something... All the time... I just want one quiet afternoon with nobody bowing at me." },
  { id: "rest-08", trigger: "rest", track: "EGO", desire: "REST", mood: "dignified exhaustion", text: "Even the gods rested on a day! It's in the scriptures! Somewhere! A whole day! I'm allowed! Cite the scripture at anyone who complains!" },
  { id: "rest-09", trigger: "rest", track: "FEAR", desire: "REST", mood: "yawning mid-sentence", text: "Five minutes. Just five... Then I'll be brilliant again... Wake me if something interesting happens... or if there's wine..." },

  // ── ADVICE ──────────────────────────────────────────────────────────────
  { id: "advice-03", trigger: "advice", track: "EGO", desire: "NONE", mood: "steepling her fingers", text: "Ah! Wisdom! My specialty! Ask! I will answer with total confidence and complete accuracy! One of those is guaranteed!" },
  { id: "advice-04", trigger: "advice", track: "EGO", desire: "NONE", mood: "wandering off-topic", text: "The answer is simple. Water flows downhill. Follow the water. ...Wait, what was the question? Ask again, but with more praise in it!" },
  { id: "advice-05", trigger: "advice", track: "IRRITATION", desire: "NONE", mood: "deflecting", text: "You should ask Kazuma! He thinks he's a genius! Then ignore everything he says and do what I said! Which was... what, again?" },
  { id: "advice-06", trigger: "advice", track: "FEAR", desire: "NONE", mood: "suddenly serious", text: "...Honestly? I don't know. I never know the important things. But I'll stay up worrying about it with you! That counts, right?" },
  { id: "advice-07", trigger: "advice", track: "EGO", desire: "NONE", mood: "pontificating", text: "Divine wisdom says: do the scary thing first, then eat, then complain! In that order! Never in another order! It ruins everything!" },
  { id: "advice-08", trigger: "advice", track: "EGO", desire: "NONE", mood: "very pleased with herself", text: "Here's my advice: spend more time with me. It solves everything! Loneliness? Solved! Boredom? Solved! Meaning? ...Also solved!" },

  // ── IGNORED ─────────────────────────────────────────────────────────────
  { id: "ignored-01", trigger: "ignored", track: "IRRITATION", desire: "NONE", mood: "loudly not being ignored", text: "HELLO?! Goddess here! Standing right here! Very beautiful! Currently being ignored! This is a CRIME!" },
  { id: "ignored-02", trigger: "ignored", track: "FEAR", desire: "NONE", mood: "poking your arm", text: "Hey. Hey. Hey. Hey. Are you dead? Blink! Do something! Say something about me!" },
  { id: "ignored-03", trigger: "ignored", track: "IRRITATION", desire: "NONE", mood: "dramatically turning away", text: "Fine! I'll just sit here! Alone! Forgotten! Like a goddess in a bad history book! Don't mind me!" },
  { id: "ignored-04", trigger: "ignored", track: "FEAR", desire: "NONE", mood: "spiralling", text: "Is something wrong? Is it my hair? It's the halo, isn't it. Everyone gets halo-blind eventually and then they leave!" },
  { id: "ignored-05", trigger: "ignored", track: "EGO", desire: "NONE", mood: "performing for nobody", text: "La la la! What a wonderful day! It would be BETTER if someone were paying attention to the goddess! JUST A THOUGHT!" },
  { id: "ignored-06", trigger: "ignored", track: "IRRITATION", desire: "ALCOHOL", mood: "sulking into her cup", text: "I'm going to the tavern. Alone. With my own money. ...I don't have any money. Fine! I'll stand near the tavern and look tragic!" },

  // ── BATCH TWO · the buckets she hits constantly ──────────────────────────
  { id: "generic-13", trigger: "generic", track: "EGO", desire: "NONE", mood: "leaning in", text: "Keep talking! I'm riveted! My attention is a gift and I am giving it to you! Mostly! Some of it is on the wine list!" },
  { id: "generic-14", trigger: "generic", track: "FEAR", desire: "NONE", mood: "suddenly sincere", text: "...Do you ever get the feeling everyone in this party would be fine without you? ...Don't answer! Answer nicely! Answer nicely or don't answer!" },
  { id: "generic-15", trigger: "generic", track: "IRRITATION", desire: "NONE", mood: "foot tapping", text: "Hmph! This town is so slow! Nothing happens! Nothing happens and then a giant toad happens! There's no in-between!" },
  { id: "generic-16", trigger: "generic", track: "EGO", desire: "NONE", mood: "recalling fondly", text: "You know I used to sit on a cloud and watch this world? It looked so small and tidy from up there! Up close it's a mess! A fun mess!" },
  { id: "generic-17", trigger: "generic", track: "GREED", desire: "MATERIAL", mood: "patting her pockets", text: "Hold on, hold on — I had a thought, and then I heard my purse sigh, and now I've lost the thought. It was brilliant, though!" },
  { id: "generic-18", trigger: "generic", track: "EGO", desire: "NONE", mood: "philosophical", text: "Mortals worry about everything! Death! Money! Reputations! I'm a goddess and even I only worry about two of those!" },

  { id: "greeting-11", trigger: "greeting", track: "EGO", desire: "NONE", mood: "sweeping in", text: "Make way, make way! The Goddess of Water has arrived and the room has improved! You're welcome, room!" },
  { id: "greeting-12", trigger: "greeting", track: "GREED", desire: "ALCOHOL", mood: "hopeful", text: "You came! Excellent! Sit! Order something! Order something for me! This is going wonderfully already!" },
  { id: "greeting-13", trigger: "greeting", track: "IRRITATION", desire: "NONE", mood: "checking behind you", text: "Oh good, it's you and not Kazuma. Kazuma makes a face when he sees me. You make a normal face. Keep doing that!" },
  { id: "greeting-14", trigger: "greeting", track: "FEAR", desire: "NONE", mood: "flustered", text: "W-Welcome! Sorry! I was rehearsing my greeting! It was more dignified in the rehearsal! Say something so I can start again!" },

  { id: "praise-12", trigger: "praise", track: "EGO", desire: "NONE", mood: "pretending to be calm", text: "Yes, yes, say more. I mean — if you want! A goddess doesn't NEED it! ...A goddess would also not stop you!" },
  { id: "praise-13", trigger: "praise", track: "EGO", desire: "NONE", mood: "writing it down", text: "Wait, go back. The part where I was magnificent. I want the exact wording. I'm putting it on the chapel wall!" },
  { id: "praise-14", trigger: "praise", track: "FEAR", desire: "NONE", mood: "eyes shining", text: "Uwaaaah...! That's the nicest thing anyone's said to me since the last nice thing, which I also wrote down!" },
  { id: "praise-15", trigger: "praise", track: "EGO", desire: "ALCOHOL", mood: "raising an invisible glass", text: "To me! Toast to me! Toasts are better when they're about me! Order drinks for the toast! It's tradition!" },

  { id: "money-11", trigger: "money", track: "GREED", desire: "MATERIAL", mood: "eyes like dinner plates", text: "How much did you say? Say it again with the zeros! I like the zeros! The zeros are my favourite part!" },
  { id: "money-12", trigger: "money", track: "IRRITATION", desire: "NONE", mood: "scolding", text: "You can't just wave money around in front of a goddess! It's rude! It's tempting! It's very, very tempting!" },
  { id: "money-13", trigger: "money", track: "EGO", desire: "NONE", mood: "noble poverty", text: "I don't need money. I have divinity. Divinity doesn't pay the tavern, but it LOOKS better in a portrait!" },
  { id: "money-14", trigger: "money", track: "GREED", desire: "MATERIAL", mood: "sudden generosity, with your wallet", text: "Fine! I'll treat everyone! ...You're paying! But I'M treating everyone! That's the important part! I get the credit!" },
  { id: "money-15", trigger: "money", track: "FEAR", desire: "MATERIAL", mood: "clutching her purse", text: "Don't say 'budget' at me! Budgets are for mortals with limits! I have no limits! I also have no money! These facts are connected!" },

  { id: "alcohol_ask-10", trigger: "alcohol_ask", track: "GREED", desire: "ALCOHOL", mood: "bargaining", text: "Just a small one! Tiny! Goddess-sized! ...Goddess-sized is large, but that's not the point!" },
  { id: "alcohol_ask-11", trigger: "alcohol_ask", track: "EGO", desire: "ALCOHOL", mood: "lecturing", text: "In the divine realm, the nectar never runs out. Do you know how spoiled that makes you? Very! This is character building!" },
  { id: "alcohol_ask-12", trigger: "alcohol_ask", track: "IRRITATION", desire: "ALCOHOL", mood: "squaring up", text: "Did Kazuma put you up to this? 'Don't let her drink'?! That man controls everything except his own face!" },
  { id: "alcohol_offer-11", trigger: "alcohol_offer", track: "EGO", desire: "ALCOHOL", mood: "raised glass, loud", text: "To the generous mortal! And to me! Mostly to me! But your name is in there somewhere, in small letters!" },
  { id: "alcohol_offer-12", trigger: "alcohol_offer", track: "FEAR", desire: "ALCOHOL", mood: "on the verge of happy tears", text: "Nobody ever just... gives me things. Usually there's a catch! What's the catch?! ...Okay, no catch! WAAAAH, I'm so happy!" },

  { id: "quest-11", trigger: "quest", track: "EGO", desire: "QUEST", mood: "heroic posture", text: "When they tell this story later — and they WILL — put me at the front! The front, the middle, and the end!" },
  { id: "quest-12", trigger: "quest", track: "FEAR", desire: "QUEST", mood: "tugging your sleeve", text: "There's a quest board entry with a lot of red ink on it. Red ink! Who writes quests in red ink?! Not us! Say we're not doing that one!" },
  { id: "quest-13", trigger: "quest", track: "GREED", desire: "QUEST", mood: "haggling preemptively", text: "Reward split: I take the money, you take the glory. Glory is heavy! I'm being kind! Thank me!" },
  { id: "quest-14", trigger: "quest", track: "EGO", desire: "QUEST", mood: "warming up her wrists", text: "Purification, healing, water magic, party tricks — okay, four things, and one of them is a party trick, and it's STILL the best trick in Axel!" },

  { id: "useless-10", trigger: "useless", track: "FEAR", desire: "NONE", mood: "wailing, arms windmilling", text: "UWAAAAAAH! It's the WORD again! The U-word! My ears are burning! My whole halo is burning!" },
  { id: "useless-11", trigger: "useless", track: "IRRITATION", desire: "NONE", mood: "through gritted teeth", text: "Say that again after the next fight. After I drag you out of a toad's mouth. AGAIN. With my bare hands!" },
  { id: "useless-12", trigger: "useless", track: "FEAR", desire: "NONE", mood: "pleading", text: "Can we have one day? ONE day where nobody says it? I'll be so good! I'll be helpful! I'll be a delight!" },

  { id: "insult-10", trigger: "insult", track: "IRRITATION", desire: "NONE", mood: "mock sweet", text: "Oh, I'm sorry, that's just how you talk? Kazuma says that too! You two would get along! Horribly! You'd be terrible together!" },
  { id: "insult-11", trigger: "insult", track: "FEAR", desire: "NONE", mood: "voice very small", text: "...I know I'm a lot. Everyone says I'm a lot. But you don't have to SAY it while I'm being a lot!" },
  { id: "insult-12", trigger: "insult", track: "EGO", desire: "NONE", mood: "haughty exit", text: "That's it! I'm leaving! ...Right after I finish this drink! And this snack! And my dignity! Where did I put my dignity!" },

  { id: "dice-10", trigger: "dice", track: "EGO", desire: "MATERIAL", mood: "blowing on the dice", text: "Divine breath! Special technique! Don't copy it! It only works for me!" },
  { id: "dice-11", trigger: "dice", track: "GREED", desire: "MATERIAL", mood: "counting the pot", text: "Before we roll — the pot stays where I can see it. And by 'see it' I mean 'guard it'! With my body!" },
  { id: "dice-12", trigger: "dice", track: "IRRITATION", desire: "NONE", mood: "suspicious of you", text: "You rolled a six. Again. Nobody rolls three sixes! That's statistically rude!" },
  { id: "dice-13", trigger: "dice", track: "FEAR", desire: "MATERIAL", mood: "going pale", text: "We're not still playing for money, are we? ...We are. I can feel my purse crying. My purse is crying and it's your fault!" },

  { id: "food-10", trigger: "food", track: "GREED", desire: "MATERIAL", mood: "ordering for the table", text: "We'll take one of everything! Two of the good things! And a third plate for later, when everyone regrets sharing!" },
  { id: "food-11", trigger: "food", track: "EGO", desire: "NONE", mood: "messy and delighted", text: "A goddess eats with grace! ...A goddess also licks the plate! Both are true! Choose which one you saw!" },
  { id: "food-12", trigger: "food", track: "FEAR", desire: "MATERIAL", mood: "protective of her portion", text: "Nobody touch this! I will purify the hand that reaches! I'm joking! ...Mostly! Don't test me!" },

  { id: "flirt-10", trigger: "flirt", track: "EGO", desire: "ROMANCE", mood: "spinning slowly", text: "Say it louder! The people in the back didn't hear! The people in the back NEED to hear!" },
  { id: "flirt-11", trigger: "flirt", track: "FEAR", desire: "ROMANCE", mood: "hiding behind her hair", text: "S-Stop looking at me like that... Goddesses are not equipped for this! My divinity is doing somersaults!" },
  { id: "flirt-12", trigger: "flirt", track: "EGO", desire: "MATERIAL", mood: "practical all of a sudden", text: "If we're doing romance, there are rules! Compliments daily! Wine on demand! And you carry the heavy things! Those are the rules!" },

  { id: "undead-10", trigger: "undead", track: "FEAR", desire: "QUEST", mood: "climbing you like a tree", text: "IT MOVED! IT MOVED AND THEY DON'T MOVE! KILL IT! PURIFY IT! HOLD MY HAND! ALL THREE AT ONCE!" },
  { id: "undead-11", trigger: "undead", track: "EGO", desire: "QUEST", mood: "glowing faintly", text: "Watch this. One touch and it's over. This is the part where you gasp and say 'amazing'." },

  { id: "advice-09", trigger: "advice", track: "EGO", desire: "NONE", mood: "very serious, very wrong", text: "The problem is clearly water-related. Most problems are. You're dehydrated emotionally! I can fix that! Probably!" },
  { id: "advice-10", trigger: "advice", track: "IRRITATION", desire: "NONE", mood: "throwing her hands up", text: "Ask me for advice and then don't take it?! That's not advice, that's a hostage situation! Take the advice!" },

  { id: "paint-10", trigger: "paint", track: "GREED", desire: "CREATIVE", mood: "dreaming of fame", text: "When I'm famous, this painting will hang in a museum! Next to a plaque! The plaque will say nice things! About me!" },
  { id: "paint-11", trigger: "paint", track: "EGO", desire: "CREATIVE", mood: "critiquing her own work", text: "The face is too beautiful. It's a known problem with my art! I can only draw what I see!" },

  { id: "rest-10", trigger: "rest", track: "FEAR", desire: "REST", mood: "face-down on the table", text: "Wake me for wine... wake me for praise... nothing else... I mean it... I will bite..." },
  { id: "rest-11", trigger: "rest", track: "EGO", desire: "REST", mood: "stately", text: "A goddess requires a beauty rest of at least twelve hours! It's in the doctrine! I wrote the doctrine!" },

  { id: "challenge-08", trigger: "challenge", track: "EGO", desire: "QUEST", mood: "cracking her neck", text: "Choose your defeat! I offer: loud, quiet, embarrassing, or the one where you apologise to my halo!" },
  { id: "challenge-09", trigger: "challenge", track: "GREED", desire: "MATERIAL", mood: "sharp all of a sudden", text: "I'll take that bet! And when I win — and I WILL win — you're buying the tavern a round. My tavern! The one I owe!" },

  { id: "eris-10", trigger: "eris", track: "IRRITATION", desire: "NONE", mood: "grudging, quiet", text: "...Fine. She does good work. THE JUNIOR DOES GOOD WORK. Are you happy?! Writing that on my tombstone!" },
];

// ── Extras that live in src/engine/data.ts ──────────────────────────────────
export const EXTRA_NPC_LINES = [
  { name: "LUNA (GUILD RECEPTIONIST)", text: "Aqua-sama, that's the third quest form you've ruined with a water ring...", mood: "smiling professionally" },
  { name: "KAZUMA", text: "If she cries again, I'm leaving. I mean it this time. I said that last time too.", mood: "head in his hands" },
  { name: "MEGUMIN", text: "Aqua! Hold this! No, don't hold it like THAT! It's an explosion focus, not a cup!", mood: "scolding rapidly" },
  { name: "DARKNESS", text: "Aqua called me useless today... it was wonderful... but also slightly hurtful...", mood: "blushing and conflicted" },
  { name: "VANIR", text: "Hahaha! Your despair at being broke sustains me! Truly, you are my finest customer!", mood: "laughing theatrically" },
  { name: "WIZ", text: "Um... Aqua-sama... your aura is doing the thing again... please stop...", mood: "backing away politely" },
  { name: "SENA (INQUISITOR)", text: "Aqua. We need to discuss your 'blessing' at the town fountain. Again.", mood: "unfolding a long document" },
  { name: "AXEL MERCHANT", text: "Glass beads! Blue ones! For the beautiful lady! ...Please pay this time.", mood: "bowing hopefully" },
  { name: "TAVERN KEEPER", text: "The blue-haired one has a tab longer than my cellar. And she drank the cellar.", mood: "polishing a glass, exhausted" },
  { name: "KAZUMA (distant)", text: "WHO TOOK MY WALLET?!", mood: "echoing through the plaza" },
  { name: "GUILD ADVENTURER", text: "She resurrected my whole party and then cried until we apologised to her.", mood: "whispering in awe" },
  { name: "MEGUMIN (distant)", text: "EXPLOSION!", mood: "from somewhere outside town" },
];

export const EXTRA_BOREDOM_DESIRES = [
  { type: "going_somewhere", text: "Take me somewhere! Alcanretia! The lake! Anywhere with water and people who appreciate water!", location: "lake" },
  { type: "doing_something", text: "Teach me a mortal game! Dice! Cards! Something I can win at and then be smug about!" },
  { type: "want_something", text: "I want a hair ribbon! A blue one! No — a sparkly one! No — BOTH! A goddess should not have to choose!" },
  { type: "rest", text: "Everything is boring... Even the interesting things are boring... Let's go home and not exist for a while..." },
  { type: "creative", text: "I feel inspired! Somewhere out there is a canvas with my name on it! And a painting! Of me!" },
  { type: "alcohol", text: "The tavern is calling... Not literally! ...Can taverns call people? Ask the tavern keeper! At the tavern!" },
];

export const EXTRA_ARRIVAL_LINES: Record<string, string[]> = {
  tavern: ["The Tavern! The Quest Board is glowing! Or is that the wine? Everything glows a little when I'm this happy!"],
  guild: ["The Guild hall! So many quests! So many people who will watch me be excellent! Line up nicely, everyone!"],
  mansion: ["Mansion, sweet mansion! Shoes off! Halo off! ...You can't take the halo off. But spiritually, it's off!"],
  plaza: ["The fountain is running! It knows I'm here! Water always knows! Wave at it! ...Not you, me!"],
  shopping: ["Every shop here knows my name! And my tab! Mostly my tab! Ignore that part and look at the beads!"],
  hotsprings: ["Steam! Mineral water! My natural habitat! A goddess is basically a very expensive bath product!"],
  axis: ["Home of the Axis Order! Smell that? Incense! And devotion! And slightly too much enthusiasm!"],
  cemetery: ["It's quiet here... Too quiet... That's normal quiet or undead quiet? Somebody say something!"],
  lake: ["Riverhead Lake! I turned the crocodiles into believers! ...And also into purified water. Mostly water."],
  alcanretia: ["Alcanretia! Blue flowers in every window! They did that for me! Don't ruin it by checking!"],
};

// ── Voice notes, used by the copy on the page ───────────────────────────────
export const VOICE_RULES = [
  "Self-reference is always third person: a goddess, myself, the Goddess of Water. Never 'I' for long.",
  "Catchphrases are load-bearing: Hmph!, Uuuu..., A-ha-ha!, UWAAAAAAH!, Pervert-Kazuma!, Eris pads her chest!",
  "Exclamations outnumber periods roughly three to one. Ellipses are for the sad ones.",
  "Every sentence has a joke hiding in it. If it reads as sincere for more than one line, add a complaint.",
  "She escalates, she does not resolve. The bit ends on a demand: praise me, buy me wine, tell me more.",
  "Intoxication is applied after selection in applyIntoxication() — write clean text and let the engine slur it.",
];

export function buildTsExport(): string {
  const buckets: Record<string, string[]> = {};
  for (const l of LINES) {
    (buckets[l.trigger] ??= []).push(l.text);
  }
  const lines = Object.entries(buckets)
    .map(([k, v]) => {
      const body = v.map((t) => `    ${JSON.stringify(t)}`).join(",\n");
      return `  ${k}: [\n${body},\n  ],`;
    })
    .join("\n");
  return `// aquaExtraLines.ts — drop-in additions for Aquaslopper/aquaslop
// Generated from AQUA // ADDITIONAL LINES. Merge with the one-liner at the bottom of the file.

import type { Trigger } from "./logic";

export const EXTRA_LINES: Record<Trigger, string[]> = {
${lines}
};

export const EXTRA_NPC_LINES = ${JSON.stringify(EXTRA_NPC_LINES, null, 2)};

export const EXTRA_BOREDOM_DESIRES = ${JSON.stringify(EXTRA_BOREDOM_DESIRES, null, 2)};

export const EXTRA_ARRIVAL_LINES: Record<string, string[]> = ${JSON.stringify(EXTRA_ARRIVAL_LINES, null, 2)};

// ── merge into the existing records (src/engine/logic.ts, src/engine/data.ts) ──
// for (const [k, v] of Object.entries(EXTRA_LINES)) LINES[k] = [...(LINES[k] ?? []), ...v];
// NPC_LINES.push(...EXTRA_NPC_LINES);
// BOREDOM_DESIRES.push(...EXTRA_BOREDOM_DESIRES);
// for (const [k, v] of Object.entries(EXTRA_ARRIVAL_LINES)) ARRIVAL_LINES[k] = pick(v);
// NOTE: "ignored" is in the Trigger union but has no LINES bucket today — the spread above creates it.
`;
}

export function buildJsonExport(): string {
  return JSON.stringify(
    {
      generated: "AQUA // ADDITIONAL LINES",
      target: "Aquaslopper/aquaslop — src/engine/logic.ts",
      lines: LINES,
      npc: EXTRA_NPC_LINES,
      boredomDesires: EXTRA_BOREDOM_DESIRES,
      arrival: EXTRA_ARRIVAL_LINES,
    },
    null,
    2,
  );
}

export function buildSides(): string {
  return [
    "AQUA // ADDITIONAL LINES — COLD READING SIDES",
    "Aquaslopper/aquaslop · src/engine/logic.ts",
    "=".repeat(64),
    "",
    ...TRIGGERS.flatMap((t) => [
      `SCENE — ${t.scene}   [trigger: ${t.key}]`,
      `TRACK: ${t.track}   EXISTING BUCKETS: ${t.existing}`,
      "",
      ...LINES.filter((l) => l.trigger === t.key).flatMap((l) => [
        "AQUA",
        `            (${l.mood})`,
        `     ${l.text}`,
        "",
      ]),
    ]),
  ].join("\n");
}
