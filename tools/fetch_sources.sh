#!/usr/bin/env bash
# Download raw word lists into tools/sources/ (git-ignored).
# Then run: python3 tools/build_wordlists.py
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p sources
cd sources

LB=https://raw.githubusercontent.com/lorenbrichter/Words/master/Words
for l in en es de fr; do
  curl -fsSL -o "lb_$l.txt" "$LB/$l.txt"
done
curl -fsSL -o enable.txt https://raw.githubusercontent.com/dolph/dictionary/master/enable1.txt

# SJP.PL word-game list (Polish). The zip name changes with each release.
SJP_ZIP=$(curl -fsSL https://sjp.pl/sl/growy/ | grep -oE 'sjp-[0-9]+\.zip' | head -1)
curl -fsSL -o sjp.zip "https://sjp.pl/sl/growy/$SJP_ZIP"
unzip -o -q sjp.zip slowa.txt
mv slowa.txt sjp_pl.txt
rm sjp.zip
ls -la
