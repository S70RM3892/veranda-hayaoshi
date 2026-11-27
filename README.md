# ベランダ教 サビ早押しクイズ

ベランダ教の曲のサビ20秒を聴いて、曲名またはサムネを早押しで当てるクイズ。ランキングは Supabase に保存。

## 曲を追加・修正する

1. YouTube Studio から動画(mp4)をダウンロードフォルダに保存する
2. `tools/songs_src.tsv` に `動画ID<TAB>タイトル` を追記する
3. `python tools/process.py` を実行(要 ffmpeg / numpy)

サビ位置がずれている曲は `songs.json` の `start`(秒)を直して `"lock": true` を付け、
`python tools/process.py --redo <動画ID>` で切り出し直す。

## 構成

- `index.html` / `style.css` / `app.js` — ゲーム本体(GitHub Pages でそのまま配信)
- `songs.json` — 曲リスト(ID・タイトル・サビ開始秒)
- `audio/<ID>.mp3` — サビ20秒
- `thumbs/<ID>.jpg` — サムネ
- ランキング: Supabase テーブル `public.scores`(誰でも閲覧・登録可、RLSで値の範囲を制限)
