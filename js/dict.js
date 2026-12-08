// Lazy dictionary lookups against the prefix shards in /wordlists.
// Nothing is downloaded until a word is actually challenged.
const indexCache = new Map();
const shardCache = new Map();

const hex = (s) => Array.from(new TextEncoder().encode(s), (b) => b.toString(16).padStart(2, "0")).join("");

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  return res.text();
}

function loadIndex(lang) {
  if (!indexCache.has(lang)) {
    indexCache.set(lang, fetchText(`wordlists/${lang}/index.json`).then((t) => new Set(JSON.parse(t).shards)));
  }
  return indexCache.get(lang);
}

function loadShard(lang, key) {
  const id = `${lang}/${key}`;
  if (!shardCache.has(id)) {
    shardCache.set(id, fetchText(`wordlists/${lang}/${hex(key)}.txt`).then((t) => new Set(t.split("\n"))));
  }
  return shardCache.get(id);
}

async function inLanguage(word, lang) {
  const keys = await loadIndex(lang);
  for (let n = Math.min(word.length, 8); n >= 1; n--) {
    const prefix = word.slice(0, n);
    if (keys.has(prefix)) return (await loadShard(lang, prefix)).has(word);
  }
  return false;
}

// Returns the list of languages (codes) the word is valid in; empty if none.
export async function lookup(word, langs) {
  const w = word.toLowerCase();
  const hits = await Promise.all(langs.map((l) => inLanguage(w, l)));
  return langs.filter((_, i) => hits[i]);
}
