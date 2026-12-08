# Polyglot Tiles

A free, static, multilingual crossword-tile game for GitHub Pages. Pick any mix of
English, Spanish, Polish, German and French. A word counts if it is valid in **any** of the
chosen languages.

The game **never tells you whether a word is valid**. You can play anything, and the next player
may **challenge** your move. Only then is the dictionary checked. If any word is not found, the
move is withdrawn. If every word is valid, the challenger pays the penalty you chose at setup
(lose turn / −10 points / nothing).

- Pass-and-play on one device, with racks hidden between turns.
- **Share link**: the whole game is compressed into the URL, so you can play by message across
  devices (it's honour-based: racks are inside the link).
- Tile bags are merged per language combo: the letter share and the points are both averages of
  the chosen languages. Polish adds ą ć ę ł ń ó ś ź ż, Spanish adds ñ, German adds ä ö ü.
- Accents that a language's word game ignores are stripped (Spanish á→a, French é→e, German ß→ss).

## Deploy to GitHub Pages

```sh
gh repo create polyglot-tiles --public --source . --push
gh api -X POST repos/{owner}/polyglot-tiles/pages -f 'source[branch]=main' -f 'source[path]=/'
```

Or go to Settings → Pages → Deploy from branch → `main` / root.

## Rebuilding the word lists

```sh
tools/fetch_sources.sh            # downloads raw lists to tools/sources/ (git-ignored)
python3 tools/build_wordlists.py  # writes wordlists/<lang>/ prefix shards
```

Each language is split into small prefix shards (≤ ~250 KB). A challenge downloads only the shard
it needs, so the browser never loads the whole 3-million-word Polish list.

To add a language, add its tile set to `js/langs.js` and its sources and alphabet to
`tools/build_wordlists.py`.

## Word list credits

- Polish: [SJP.PL word-game list](https://sjp.pl/sl/growy/), CC BY 4.0 / GPL 2
- English, Spanish, German, French: [lorenbrichter/Words](https://github.com/lorenbrichter/Words), CC0
- English: [ENABLE](https://github.com/dolph/dictionary), public domain
