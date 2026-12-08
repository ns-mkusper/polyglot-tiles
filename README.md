# Polyglot Tiles

A free, static, multilingual crossword-tile game for GitHub Pages. Pick any mix of
English, Spanish, Polish, German and French. A word counts if it is valid in **any** of the
chosen languages.

The game **never tells you whether a word is valid**. You can play anything, and the next player
may **challenge** your move. Only then is the dictionary checked. If any word is not found, the
move is withdrawn. If every word is valid, the challenger pays the penalty you chose at setup
(lose turn / −10 points / nothing).

- Pass-and-play on one device, with racks hidden between turns.
- Remote play by link: the whole game is compressed into the URL, so you can play by message
  across devices (see below).
- Tile bags are merged per language combo: the letter share and the points are both averages of
  the chosen languages. Polish adds ą ć ę ł ń ó ś ź ż, Spanish adds ñ, German adds ä ö ü.
- Accents that a language's word game ignores are stripped (Spanish á→a, French é→e, German ß→ss).

## Playing someone on another device

1. Open the site and choose **Where are you playing? → Separate devices: send a link after each turn**.
   Put yourself as Player 1, pick languages, and press **Start game**.
2. Make your move. The game then shows **Send link**: on a phone this opens the share sheet
   (Messages, WhatsApp…), and on a desktop it copies the link for you to paste anywhere.
3. Your opponent opens the link, taps **show my tiles**, plays (or challenges your move), and sends a
   new link back. Open it and the game continues where it left off.

Always open the newest link. If you open an older one than the game saved on your device, the
game warns you before rewinding. There is no server: the link holds the whole game, both racks
included, so it's on the honour system.

## Controls

- **Drag** a tile from your rack onto the board, drag a placed tile to another square or back to
  the rack, or drag tiles along the rack to rearrange them. Tap a tile and then a square works too.
- **Shuffle** mixes up your rack, **Recall** brings placed tiles back, **Swap** trades tiles with the bag.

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
