"""exclude_events.txt を、ネットにつながずに今の stars.json へ当てる（出来事を外すだけ）。

    python scripts/apply_exclude_events.py

fetch_wikidata.py --refilter が Wikidata の混雑で止まるときの代わり。人物の除外はしない（それは --refilter で）"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from fetch_wikidata import OUT, clean_events, load_exclude_events  # noqa: E402

stars = json.loads(OUT.read_text(encoding="utf-8"))
ex = load_exclude_events()
n = 0
for s in stars:
    before = s["ev"]
    s["ev"] = clean_events(s["en"], s["f"], s["ev"], ex)
    for e in before:
        if e not in s["ev"]:
            n += 1
            print(f"  外した: {s['en']} | {e['en']} ({e['date'][:4]})")
OUT.write_text(json.dumps(stars, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"外した出来事 {n} 件")
