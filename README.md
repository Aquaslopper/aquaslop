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

> Aqua's authored dialogue and local game logic remain in control. An optional TinyAI v8 selector can rank existing lines for ordinary chat; it does not write or alter dialogue. No paid API, account, or remote inference service is used. The current session resets when the page is reloaded.

### Optional TinyAI line selection

Use **TinyAI On/Off** in the chat header to opt in. It is off by default and loads its approximately **1.26 MiB** model bundle from this site only when first needed. Ranking runs in a browser worker; only the current message and the trigger's authored line options are sent to it, with no conversation history. The selector returns an index into that fixed line menu, never free-form text. If inference fails, Aqua's normal authored dialogue selection takes over. The existing game code continues to control triggers, mood, memory, quests, movement, battles, and purchases. Turning it off leaves the original selection path unchanged.

## 🚀 Run it locally

You'll need [Node.js](https://nodejs.org/) (22 or newer recommended) and npm.

```bash
git clone https://github.com/Aquaslopper/aquaslop.git
cd aquaslop
npm ci
npm run dev
```

Vite prints a local URL in the terminal. Open it in your browser to play.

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
