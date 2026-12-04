# N64 Player

A browser Nintendo 64 emulator. Open `index.html` (served over http), pick a game
file you own (`.z64`, `.n64`, `.v64`, or a `.zip` / `.7z` / `.rar` holding one) and play.
The file is read locally in the browser and never uploaded.

Built on [EmulatorJS](https://github.com/EmulatorJS/EmulatorJS) 4.2.3 and the
mupen64plus-next core (GPL-3.0, see `data/LICENSE-EmulatorJS.txt`). The core is
stored unpacked in `data/cores/` and `data/src/emulator.js` has two small patches
(marked `Patched:`) so it runs on hosts that can't serve `.data` files or make
outside network requests.

Run locally:

    python3 -m http.server 8000   # then open http://localhost:8000

Keyboard: WASD stick, L = A, K = B, Space = Z, E/Q = R/L, Enter = Start,
arrow keys = C buttons, T/F/G/H = D-pad. Gamepads work automatically.
