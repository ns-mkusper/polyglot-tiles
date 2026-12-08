// Tile distributions per language: letter -> [count, points].
// Based on the standard 100-tile word-game sets for each language
// (Spanish without the CH/LL/RR digraph tiles, folded into C/L/R).
export const LANGS = {
  en: {
    name: "English", flag: "🇬🇧",
    tiles: {
      a: [9, 1], b: [2, 3], c: [2, 3], d: [4, 2], e: [12, 1], f: [2, 4], g: [3, 2], h: [2, 4],
      i: [9, 1], j: [1, 8], k: [1, 5], l: [4, 1], m: [2, 3], n: [6, 1], o: [8, 1], p: [2, 3],
      q: [1, 10], r: [6, 1], s: [4, 1], t: [6, 1], u: [4, 1], v: [2, 4], w: [2, 4], x: [1, 8],
      y: [2, 4], z: [1, 10],
    },
  },
  es: {
    name: "Español", flag: "🇪🇸",
    tiles: {
      a: [12, 1], b: [2, 3], c: [5, 3], d: [5, 2], e: [12, 1], f: [1, 4], g: [2, 2], h: [2, 4],
      i: [6, 1], j: [1, 8], k: [1, 8], l: [5, 1], m: [2, 3], n: [5, 1], "ñ": [1, 8], o: [9, 1],
      p: [2, 3], q: [1, 5], r: [6, 1], s: [6, 1], t: [4, 1], u: [5, 1], v: [1, 4], w: [1, 8],
      x: [1, 8], y: [1, 4], z: [1, 10],
    },
  },
  pl: {
    name: "Polski", flag: "🇵🇱",
    tiles: {
      a: [9, 1], "ą": [1, 5], b: [2, 3], c: [3, 2], "ć": [1, 6], d: [3, 2], e: [7, 1], "ę": [1, 5],
      f: [1, 5], g: [2, 3], h: [2, 3], i: [8, 1], j: [2, 3], k: [3, 2], l: [3, 2], "ł": [2, 3],
      m: [3, 2], n: [5, 1], "ń": [1, 7], o: [6, 1], "ó": [1, 5], p: [3, 2], r: [4, 1], s: [4, 1],
      "ś": [1, 5], t: [3, 2], u: [2, 3], w: [4, 1], y: [4, 2], z: [5, 1], "ź": [1, 9], "ż": [1, 5],
    },
  },
  de: {
    name: "Deutsch", flag: "🇩🇪",
    tiles: {
      a: [5, 1], "ä": [1, 6], b: [2, 3], c: [2, 4], d: [4, 1], e: [15, 1], f: [2, 4], g: [3, 2],
      h: [4, 2], i: [6, 1], j: [1, 6], k: [2, 4], l: [3, 2], m: [4, 3], n: [9, 1], o: [3, 2],
      "ö": [1, 8], p: [1, 4], q: [1, 10], r: [6, 1], s: [7, 1], t: [6, 1], u: [6, 1], "ü": [1, 6],
      v: [1, 6], w: [1, 3], x: [1, 8], y: [1, 10], z: [1, 3],
    },
  },
  fr: {
    name: "Français", flag: "🇫🇷",
    tiles: {
      a: [9, 1], b: [2, 3], c: [2, 3], d: [3, 2], e: [15, 1], f: [2, 4], g: [2, 2], h: [2, 4],
      i: [8, 1], j: [1, 8], k: [1, 10], l: [5, 1], m: [3, 2], n: [6, 1], o: [6, 1], p: [2, 3],
      q: [1, 8], r: [6, 1], s: [6, 1], t: [6, 1], u: [6, 1], v: [2, 4], w: [1, 10], x: [1, 10],
      y: [1, 10], z: [1, 10],
    },
  },
};

export const BAG_SIZE = 100;
export const BLANKS = 2;

const collator = new Intl.Collator("pl"); // sorts ą after a, ñ after n, etc.

// Merge the selected languages into one tile set: each letter's share of the
// bag is the average of its share in each language, and its points are the
// average of its points in the languages that have it.
export function mergeTiles(codes) {
  const letters = new Set();
  codes.forEach((c) => Object.keys(LANGS[c].tiles).forEach((l) => letters.add(l)));
  const rows = [...letters].map((l) => {
    let share = 0, pts = 0, n = 0;
    for (const c of codes) {
      const t = LANGS[c].tiles[l];
      if (t) { share += t[0]; pts += t[1]; n++; }
    }
    return { l, exact: share / codes.length, points: Math.max(1, Math.round(pts / n)) };
  });
  // Largest-remainder rounding to BAG_SIZE, with at least one of every letter.
  const total = rows.reduce((s, r) => s + r.exact, 0);
  rows.forEach((r) => {
    r.exact = (r.exact * BAG_SIZE) / total;
    r.count = Math.max(1, Math.floor(r.exact));
  });
  let used = rows.reduce((s, r) => s + r.count, 0);
  const byRemainder = [...rows].sort((a, b) => (b.exact - b.count) - (a.exact - a.count));
  for (let i = 0; used < BAG_SIZE; i = (i + 1) % byRemainder.length, used++) byRemainder[i].count++;
  while (used > BAG_SIZE) {
    const r = [...rows].filter((x) => x.count > 1).sort((a, b) => (a.exact - a.count) - (b.exact - b.count))[0];
    r.count--; used--;
  }
  rows.sort((a, b) => collator.compare(a.l, b.l));
  return rows.map(({ l, count, points }) => ({ l, count, points }));
}
