// ROM randomizer for the US English release of the Emerald GBA cartridge
// (game code BPEE, revision 0). It works only on a ROM the user opens; it
// contains no game data, only the locations of tables inside the ROM.

const GAME_CODE = 'BPEE';

const OFFSETS = {
  baseStats: 0x3203cc,      // 28 bytes per species
  trainers: 0x310030,       // 40 bytes per trainer
  trainerCount: 855,
  wildHeaders: 0x552d48,    // 20 bytes per map, ends with mapGroup 0xFF
  starters: 0x5b1df8,       // three u16 species ids
};

// Internal species ids: 1-251 and 277-411 are real; 252-276 are empty slots.
const VALID_SPECIES = [];
for (let s = 1; s <= 251; s++) VALID_SPECIES.push(s);
for (let s = 277; s <= 411; s++) VALID_SPECIES.push(s);

// Legendary and mythical species (internal ids).
const LEGENDARY = new Set([144, 145, 146, 150, 151, 243, 244, 245, 249, 250, 251,
  401, 402, 403, 404, 405, 406, 407, 408, 409, 410]);

const ROM_BASE = 0x08000000;

function makeRng(seed) {
  let h = 2166136261 >>> 0;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  let a = h || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function identifyRom(bytes) {
  const code = String.fromCharCode(...bytes.subarray(0xac, 0xb0));
  const title = String.fromCharCode(...bytes.subarray(0xa0, 0xac)).replace(/\0+$/, '');
  return { code, title, revision: bytes[0xbc], supported: code === GAME_CODE && bytes[0xbc] === 0 };
}

export function randomizeRom(input, opts = {}) {
  const o = {
    seed: String(Date.now()),
    wild: 'slot',           // 'off' | 'slot' | 'area' | 'global'
    starters: true,
    trainers: true,
    noLegendaries: true,
    similarStrength: true,
    trainerLevelBoost: 0,   // percent, 0-100
    ...opts,
  };
  const info = identifyRom(input);
  if (!info.supported) {
    throw new Error(`This ROM isn't supported (game code ${info.code}, revision ${info.revision}). ` +
      'The randomizer needs the US English Emerald ROM, revision 0 (code BPEE).');
  }

  const rom = new Uint8Array(input);
  const dv = new DataView(rom.buffer, rom.byteOffset, rom.byteLength);
  const u16 = (off) => dv.getUint16(off, true);
  const u32 = (off) => dv.getUint32(off, true);
  const setU16 = (off, v) => dv.setUint16(off, v, true);
  const ptr = (p) => {
    if (p === 0) return null;
    const off = p - ROM_BASE;
    if (off < 0 || off >= rom.length) throw new Error(`Bad pointer 0x${p.toString(16)} — ROM looks modified.`);
    return off;
  };

  // Sanity check: species 1 should have the expected stat line in the stats table.
  const bulba = rom.subarray(OFFSETS.baseStats + 28, OFFSETS.baseStats + 34);
  if ([45, 49, 49, 45, 65, 65].some((v, i) => bulba[i] !== v)) {
    throw new Error('The stats table is not where expected — this ROM looks modified.');
  }

  const rng = makeRng(o.seed);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const bst = (s) => {
    const b = OFFSETS.baseStats + s * 28;
    return rom[b] + rom[b + 1] + rom[b + 2] + rom[b + 3] + rom[b + 4] + rom[b + 5];
  };
  const pool = VALID_SPECIES.filter((s) => !(o.noLegendaries && LEGENDARY.has(s)));

  const replacement = (orig) => {
    if (!o.similarStrength || !VALID_SPECIES.includes(orig)) return pick(pool);
    const target = bst(orig);
    for (const band of [0.1, 0.2, 0.35, 1]) {
      const close = pool.filter((s) => Math.abs(bst(s) - target) <= target * band);
      if (close.length >= 3) return pick(close);
    }
    return pick(pool);
  };

  const mapped = (cache, orig) => {
    if (!cache.has(orig)) cache.set(orig, replacement(orig));
    return cache.get(orig);
  };

  const log = { seed: o.seed, wildSlots: 0, trainerMons: 0, starters: [] };

  // Wild encounters
  if (o.wild !== 'off') {
    const globalMap = new Map();
    const slotCounts = [12, 5, 5, 10]; // land, water, rock smash, fishing
    for (let h = OFFSETS.wildHeaders; rom[h] !== 0xff; h += 20) {
      const areaMap = new Map();
      for (let t = 0; t < 4; t++) {
        const infoOff = ptr(u32(h + 4 + t * 4));
        if (infoOff === null) continue;
        const monsOff = ptr(u32(infoOff + 4));
        for (let i = 0; i < slotCounts[t]; i++) {
          const at = monsOff + i * 4 + 2;
          const orig = u16(at);
          let next;
          if (o.wild === 'global') next = mapped(globalMap, orig);
          else if (o.wild === 'area') next = mapped(areaMap, orig);
          else next = replacement(orig);
          setU16(at, next);
          log.wildSlots++;
        }
      }
    }
  }

  // Starters
  if (o.starters) {
    const chosen = [];
    for (let i = 0; i < 3; i++) {
      const at = OFFSETS.starters + i * 2;
      let s;
      do { s = replacement(u16(at)); } while (chosen.includes(s));
      chosen.push(s);
      setU16(at, s);
    }
    log.starters = chosen;
  }

  // Trainer parties
  if (o.trainers || o.trainerLevelBoost > 0) {
    for (let t = 1; t < OFFSETS.trainerCount; t++) {
      const base = OFFSETS.trainers + t * 40;
      const flags = rom[base];
      const size = rom[base + 32];
      const partyOff = ptr(u32(base + 36));
      if (partyOff === null || size < 1 || size > 6) continue;
      const stride = flags & 1 ? 16 : 8;
      for (let i = 0; i < size; i++) {
        const m = partyOff + i * stride;
        if (o.trainers) { setU16(m + 4, replacement(u16(m + 4))); log.trainerMons++; }
        if (o.trainerLevelBoost > 0) {
          rom[m + 2] = Math.min(100, Math.round(rom[m + 2] * (1 + o.trainerLevelBoost / 100)));
        }
      }
    }
  }

  // Fix the cartridge header checksum so the ROM stays valid.
  let chk = 0;
  for (let i = 0xa0; i <= 0xbc; i++) chk = (chk - rom[i]) & 0xff;
  rom[0xbd] = (chk - 0x19) & 0xff;

  return { rom, log };
}
