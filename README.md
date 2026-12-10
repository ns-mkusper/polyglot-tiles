# Polyglot Tiles

A free, static, multilingual crossword-tile game for GitHub Pages. Pick any mix of
English, Spanish, Polish, German and French. A word counts if it is valid in **any** of the
chosen languages.

The game **never tells you whether a word is valid**. You can play anything, and the next player
may **challenge** your move. Only then is the dictionary checked. If any word is not found, the
move is withdrawn. If every word is valid, the challenger pays the penalty you chose at setup
(lose turn / −10 points / nothing).

- Pass-and-play on one device, with racks hidden between turns.
- Live online play with an invite link, or turn-by-turn play by sending a link (see below).
- Tile bags are merged per language combo: the letter share and the points are both averages of
  the chosen languages. Polish adds ą ć ę ł ń ó ś ź ż, Spanish adds ñ, German adds ä ö ü.
- Accents that a language's word game ignores are stripped (Spanish á→a, French é→e, German ß→ss).

## Playing someone on another device

**Live (recommended):** choose **Where are you playing? → Online, live: invite friends with a link**,
put yourself as Player 1 and press **Start game**. Send the invite link once (the button opens the
share sheet on phones, or copies the link). Whoever opens it takes the next free seat, and from then on
every move appears on all screens instantly. Each device shows only its own rack.

You can stop and come back later. Every device saves the game after each move. Reopen the site and
press **Resume saved game** (or open the invite link again), and you reconnect to the same seat. Any
player can host the room, not just its creator: whoever is there first holds it, and if they leave
someone else takes over. If you move while the others are away, they pick up your move as soon as
you're both online again.

The connection is peer-to-peer over WebRTC using [PeerJS](https://peerjs.com/): its free public server
only introduces the browsers to each other, and no game data is stored anywhere. Each saved copy lives
in that browser's storage, so clearing site data or using a private window loses that device's copy.
Some strict networks (certain corporate Wi-Fi or mobile carriers) block direct connections. If you
can't connect, use the mode below.

**Not at the same time:** choose **Online, not at the same time: send a link after each turn**. After
each move you send a link to the next player, and they play and send one back. Always open the
newest link. If you open an older one than the game saved on your device, the game warns you
before rewinding.

Both modes rely on trust: the full game state, every rack included, goes to every device, so a
determined player could peek using the browser's developer tools.

## Controls

- **Drag** a tile from your rack onto the board, drag a placed tile to another square or back to
  the rack, or drag tiles along the rack to rearrange them. Tap a tile and then a square works too.
- **Shuffle** mixes up your rack, **Recall** brings placed tiles back, **Swap** trades tiles with the bag.
  Your rack order is kept on your device only.
- In a live game, on your opponent's turn you can still shuffle and arrange your rack, and try out
  words on the board to see what they'd score. They stay on the board for when your turn comes.
- **↩️ Undo** asks your opponent to let you take back the word you just played. If they allow it,
  the tiles come back to your rack, the points come off, and it's your turn again.
- **⏰ Hurry up** pops a dramatic countdown on your opponent's screen. It does absolutely nothing.
- When the game ends, everyone sees the winner and a review: scores, best move, longest word,
  bingos, challenges, how many words each player made in each language, and every move
  (with flags). Reopen it with **🏆 Review**.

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
