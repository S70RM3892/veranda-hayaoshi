"""Studioからダウンロードしたmp4を、サビ20秒のmp3とサムネに変換して songs.json を作る。

使い方:
  python tools/process.py            # Downloads の mp4 を取り込み、未処理の曲だけ変換
  python tools/process.py --redo ID  # 指定IDを作り直す(songs.json の start を手で直した後など)

songs.json の各曲で "lock": true にすると、その曲の start は自動検出で上書きされない。
"""
import json, os, shutil, subprocess, sys, urllib.request, unicodedata
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "work" / "raw"
AUDIO = ROOT / "audio"
THUMBS = ROOT / "thumbs"
SONGS_JSON = ROOT / "songs.json"
DOWNLOADS = Path(os.environ["USERPROFILE"]) / "Downloads"
CLIP = 20.0      # 切り出す秒数
MAX_LEN = 12 * 60  # これより長い動画はメドレー等とみなして除外
SR = 11025


def norm(s):
    s = unicodedata.normalize("NFKC", s).lower()
    return "".join(c for c in s if c.isalnum())


def load_src():
    rows = []
    for line in (ROOT / "tools" / "songs_src.tsv").read_text(encoding="utf-8").splitlines():
        if line.strip():
            vid, title = line.split("\t", 1)
            rows.append({"id": vid, "title": title.strip()})
    return rows


def import_downloads(src):
    RAW.mkdir(parents=True, exist_ok=True)
    pending = [s for s in src if not (RAW / f"{s['id']}.mp4").exists()]
    files = sorted(DOWNLOADS.glob("*.mp4"), key=lambda p: p.stat().st_mtime)
    for f in files:
        fn = norm(f.stem)
        # Chromeの重複時サフィックス " (1)" を除去
        if fn.endswith("1") and f.stem.endswith(" (1)"):
            fn = norm(f.stem[:-4])
        hits = [s for s in pending if norm(s["title"]) == fn]
        if len(hits) == 1:
            shutil.move(str(f), RAW / f"{hits[0]['id']}.mp4")
            pending.remove(hits[0])
            print("imported", hits[0]["id"], f.name)
    for s in pending:
        print("MISSING", s["id"], s["title"])


def duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                          "-of", "csv=p=0", str(path)], capture_output=True, text=True).stdout
    return float(out.strip())


def find_chorus(path, dur):
    """音量(RMS)が最も大きい CLIP 秒の区間をサビとみなして開始秒を返す。"""
    pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(SR),
                          "-f", "f32le", "-"], capture_output=True).stdout
    x = np.frombuffer(pcm, dtype=np.float32)
    if dur <= CLIP + 2 or len(x) == 0:
        return 0.0
    hop = SR // 2
    n = len(x) // hop
    rms = np.sqrt(np.mean(x[: n * hop].reshape(n, hop) ** 2, axis=1))
    win = int(CLIP * 2)
    if n <= win:
        return 0.0
    sums = np.convolve(rms, np.ones(win), "valid")
    lo = int(min(dur * 0.1, 20) * 2)            # イントロは避ける
    hi = max(lo + 1, len(sums) - int(dur * 0.05 * 2))  # アウトロも避ける
    best = lo + int(np.argmax(sums[lo:hi]))
    # 区間の直前で音量が跳ね上がる位置(サビ頭)に少し寄せる
    back = max(lo, best - 8)
    diff = np.diff(rms[back: best + 4])
    if len(diff):
        best = back + int(np.argmax(diff)) + 1
    return round(best / 2, 1)


def make_clip(vid, start):
    AUDIO.mkdir(exist_ok=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(start), "-t", str(CLIP),
                    "-i", str(RAW / f"{vid}.mp4"), "-vn",
                    # 曲ごとの音量差をそろえる(元動画が小さい曲もある)
                    "-af", f"loudnorm=I=-14:TP=-1.5:LRA=11,afade=t=in:d=0.2,afade=t=out:st={CLIP - 1.5}:d=1.5",
                    "-ar", "44100",
                    "-ac", "2", "-b:a", "128k", str(AUDIO / f"{vid}.mp3")], check=True)


def fetch_thumb(vid):
    THUMBS.mkdir(exist_ok=True)
    dst = THUMBS / f"{vid}.jpg"
    if dst.exists():
        return
    for name in ("maxresdefault", "hqdefault", "mqdefault"):
        try:
            data = urllib.request.urlopen(f"https://i.ytimg.com/vi/{vid}/{name}.jpg", timeout=20).read()
        except Exception:
            continue
        tmp = THUMBS / f"{vid}.tmp.jpg"
        tmp.write_bytes(data)
        # 480x270 に縮小して軽くする
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(tmp), "-vf",
                        "scale=480:270:force_original_aspect_ratio=increase,crop=480:270",
                        "-q:v", "4", str(dst)], check=True)
        tmp.unlink()
        return


def main():
    redo = set(sys.argv[sys.argv.index("--redo") + 1:]) if "--redo" in sys.argv else set()
    src = load_src()
    import_downloads(src)
    old = {s["id"]: s for s in json.loads(SONGS_JSON.read_text(encoding="utf-8"))} if SONGS_JSON.exists() else {}
    songs = []
    for s in src:
        vid = s["id"]
        mp4 = RAW / f"{vid}.mp4"
        prev = old.get(vid)
        if not mp4.exists():
            if prev:
                songs.append(prev)
            continue
        dur = prev["duration"] if prev and "duration" in prev else duration(mp4)
        if dur > MAX_LEN:
            print("SKIP (too long)", vid, s["title"], int(dur))
            continue
        if prev and prev.get("lock"):
            start = prev["start"]
        elif prev and vid not in redo and (AUDIO / f"{vid}.mp3").exists():
            start = prev["start"]
        else:
            start = find_chorus(mp4, dur)
        need = vid in redo or not (AUDIO / f"{vid}.mp3").exists() or (prev and prev.get("start") != start)
        if need:
            make_clip(vid, start)
            print(f"clip {vid} start={start}s  {s['title']}")
        fetch_thumb(vid)
        entry = {"id": vid, "title": (prev or s)["title"], "start": start, "duration": round(dur, 1)}
        if prev and prev.get("lock"):
            entry["lock"] = True
        songs.append(entry)
    SONGS_JSON.write_text(json.dumps(songs, ensure_ascii=False, indent=1), encoding="utf-8")
    print(len(songs), "songs ->", SONGS_JSON)


if __name__ == "__main__":
    main()
