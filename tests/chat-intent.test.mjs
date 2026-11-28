import assert from "node:assert/strict";
import test from "node:test";
import { dialogueLineOptions, INITIAL_DESIRES, interpretChatInput, selectDialogueLine } from "../src/engine/logic.ts";

// Each of these previously got only generic chat. The hint must NOT become a game trigger.
for (const [topic, messages] of Object.entries({
  food: ["I'm starving", "Aqua, I’m SO famished!", "Could we grab a quick bite?"],
  rest: ["I could use a nap", "Can we call it a night?", "I'm really worn out."],
  greeting: ["GOOD MORNING, Aqua!", "How’s it going?", "hiya!"],
})) {
  test(`recognizes ${topic} phrasing for dialogue only`, () => {
    for (const text of messages) {
      assert.deepEqual(interpretChatInput(text), { triggers: ["generic"], topicHint: topic }, text);
    }
  });
}

test("declines weak, ambiguous and negated hints", () => {
  for (const text of ["", "!?", "Aqua, please", "Do you have a napkin?", "The clouds are pink.",
    "It was a good evening for a walk", "I'm starving or worn out", "I'm not starving", "I don’t need a nap"]) {
    assert.deepEqual(interpretChatInput(text), { triggers: ["generic"], topicHint: undefined }, text);
  }
});

test("keeps explicit chat triggers, commands and their priority intact", () => {
  for (const [text, triggers] of [
    ["I'm hungry", ["food"]], ["Hi, I'm starving", ["greeting"]],
    ["Take a break from the quest", ["quest"]], ["I'm starving, roll the dice", ["dice"]],
    ["Go to the tavern", ["alcohol_ask"]], ["Give you 200 Eris", ["money", "eris"]],
    ["Buy a drink", ["alcohol_offer", "money"]],
  ]) {
    assert.deepEqual(interpretChatInput(text), { triggers, topicHint: undefined }, text);
  }
});

test("with or without a TinyAI pick, a hint changes only authored wording", (t) => {
  t.mock.method(Math, "random", () => 0.5); // Compare identical baseline game rolls.
  const state = { irr: 0, eg: 0, fr: 0, gr: 0 };
  const { triggers, topicHint } = interpretChatInput("I'm starving");
  const [recent, preferred] = dialogueLineOptions(topicHint);
  const fresh = dialogueLineOptions(topicHint, [recent]);
  const args = [triggers[0], state, INITIAL_DESIRES, "Cheerful (Bored)", [recent]];
  const baseline = selectDialogueLine(...args);

  assert.deepEqual(selectDialogueLine(...args, preferred, topicHint), { ...baseline, text: preferred });
  for (const invalidOrAbsent of [undefined, "not an authored reply", recent]) {
    const result = selectDialogueLine(...args, invalidOrAbsent, topicHint);
    assert.ok(fresh.includes(result.text));
    assert.deepEqual(result, { ...baseline, text: result.text });
  }
});
