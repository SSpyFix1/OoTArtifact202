# GBA Web Player

A browser player for Game Boy Advance ROMs that you own, with a randomizer for the
US English Emerald ROM. Your ROM is read from your own device. It is never uploaded,
and this repository contains no game files.

## Features

- **Emulation** with [mGBA](https://mgba.io) compiled to WebAssembly
- **Controls:** remappable keyboard keys, gamepad support, and on-screen touch buttons
- **Speed:** fast-forward up to 16× (hold or toggle), optional mute while fast-forwarding, and rewind
- **Saves:** in-game saves and 4 save-state slots kept in the browser, auto-save state, `.sav` download and import
- **Video:** fit-to-window or whole-number scaling, sharp or smooth pixels, FPS counter, frame skip
- **Randomizer** (Emerald US, game code BPEE, rev 0): wild encounters (per slot, per area, or 1-to-1),
  starters, trainer teams, similar-strength matching, no-legendaries, and a trainer level boost.
  It uses seeds, so a run can be repeated.

## Default keys

| GBA | Key | | Action | Key |
|---|---|---|---|---|
| D-pad | Arrow keys | | Fast-forward | Space |
| A / B | X / Z | | Rewind | R |
| L / R | A / S | | Save / load state | F5 / F7 |
| Start / Select | Enter / Backspace | | Pause | P |

You can change all of these on the Controls tab.

## Running it

The emulator uses threads, so the page must be cross-origin isolated. `coi-sw.js` takes
care of this on any static host, including GitHub Pages. You can also test it locally:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. The page reloads once the first time it opens, which
turns on the service worker.

**GitHub Pages:** go to Settings → Pages, choose "Deploy from a branch", then pick this
branch and the `/ (root)` folder.

## Files

- `index.html`, `style.css`, `app.js`: the player
- `randomizer.js`: ROM randomizer (table offsets only, no game data)
- `coi-sw.js`: service worker that adds cross-origin isolation headers
- `vendor/mgba/`: mGBA WebAssembly build (MPL-2.0, see `NOTICE.md`)

`.gitignore` blocks ROM, archive and save files, so they can't be committed by accident.
