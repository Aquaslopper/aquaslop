<div align="center">

# 💧 AQUA // DIVINE ROLEPLAY ENGINE

### Axel is peaceful. Aqua is bored. You know how this goes.

A tiny, browser-based roleplay game set in the world of *KonoSuba*. Chat with Aqua, wander around Axel, and try to keep the goddess entertained — and your wallet intact.

[**Play the live demo**](https://aquaslopper.github.io/aquaslop/)

![GitHub Actions workflow status](https://github.com/Aquaslopper/aquaslop/actions/workflows/deploy-pages.yml/badge.svg)

</div>

---

## ✨ What you can do

- **Chat with Aqua** — her reactions shift with the conversation, her mood, and what has happened so far.
- **Explore Axel** — visit familiar spots around town, from the Adventurer's Guild and tavern to the hot springs and cemetery.
- **Get into trouble** — shop, manage Eris, challenge Aqua to dice, meet locals, and deal with monster encounters.
- **Watch the mood swings** — follow Aqua's changing moods, desires, and other character-state indicators as you play.
- **Enjoy the little details** — location flavor, character cameos, and Aqua's very important artistic contributions.

> Aqua's authored dialogue and local game logic remain in control. TinyAI v8 helps choose existing lines for ordinary chat; it does not write or alter dialogue. No paid API, account, or remote inference service is used.

### TinyAI line selection

TinyAI is **on by default** in a new session. Use **TinyAI On/Off** in the chat header to switch it off or back on. The tab remembers your choice across reloads.

The browser loads the approximately **1.26 MiB** bundle from this site only when it first needs to rank lines. The worker sees only the current message and a short list of authored replies, not the conversation history. It returns the index of a reply, never free-form text. If TinyAI is off or ranking fails, Aqua uses her normal line selection. The game still controls triggers, mood, memory, quests, movement, battles, and purchases.

### Local chat topic matching

When the game’s explicit rules find no topic, a small English matcher uses [NLP.js similarity](https://github.com/axa-group/nlp.js/tree/master/packages/similarity) to compare the message with example phrases. Try **“I’m starving”** (food), **“I could use a nap”** (rest), or **“Good morning, Aqua!”** (greeting). Open **Memory** to see the topic recorded for the exchange.

A match narrows the list of authored replies, even with TinyAI switched off. If the wording is negated or there’s no clear winning topic, Aqua keeps her usual generic dialogue. Guesses never become commands: they don’t change Aqua’s desires, spend Eris, start quests, or move the player. Matching runs in the browser without an API or extra model download. The examples live in `src/engine/chatIntent.ts`.

## 🚀 Run it locally

You'll need [Node.js](https://nodejs.org/) (22 or newer recommended) and npm.

```bash
git clone https://github.com/Aquaslopper/aquaslop.git
cd aquaslop
npm ci
npm run dev
```

Vite prints a local URL in the terminal. Open it in your browser to play. Run `npm test` to check chat topic matching and authored-line selection (Node.js 22.6+).

### Build for production

```bash
npm run build
```

The production site is written to `dist/`. To preview that build locally:

```bash
npm run preview
```

## 🌐 GitHub Pages deployment

The project is configured to deploy to [aquaslopper.github.io/aquaslop](https://aquaslopper.github.io/aquaslop/) when changes reach `main`.

For a fresh repository setup, open **Settings → Pages** on GitHub and select **GitHub Actions** as the deployment source. The workflow builds the app and publishes `dist/` automatically.

## 🧰 Built with

- React + TypeScript
- Vite
- Tailwind CSS
- Lucide icons

## 📄 Disclaimer

This is an unofficial, fan-made project inspired by *KonoSuba*. It is not affiliated with or endorsed by the creators or rights holders. Characters and related trademarks belong to their respective owners.
