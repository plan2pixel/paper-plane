# Paper Plane

Hold to climb, let go to glide. Thread a paper plane through the gaps between the clouds.

**Play it:** https://plan2pixel.github.io/paper-plane/

![Paper Plane](docs/screenshot.png)

## How to play

- Hold the mouse button, your finger, Space or ↑ to climb. Let go to glide down.
- Fly through the gaps between the white clouds above and the storm clouds below.
- Grab the stars for bragging rights. Get through a gap with only a whisker to spare for a near miss.
- Press the pause button, P or Esc to pause. The game also pauses when you switch tabs.
- **Classic:** gaps get tighter and the plane gets faster, and some gaps start to drift up and down.
- **Gentle:** wider gaps and slower flight, for little pilots.

The sky turns from day to sunset to night as you fly further.

## How it's made

- TypeScript and an HTML canvas, built with [Vite](https://vite.dev). No other libraries.
- The plane has simple physics of its own: gravity pulls it down, holding adds lift, and its speed carries it forward, so it feels like gliding rather than flapping.
- Sounds are made in code with the Web Audio API.
- Best scores are saved in your browser with `localStorage`.
- Made with AI (Claude) for [Tinkerbin](https://tinkerbin.co.uk).

## Run it yourself

```bash
npm install
npm run dev     # local dev server
npm run build   # static site in dist/
```

Every push to `main` builds the site and publishes it to GitHub Pages (see `.github/workflows/pages.yml`).

## Licence

MIT
