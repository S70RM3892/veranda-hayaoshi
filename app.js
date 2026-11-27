'use strict';

// ランキング保存先 (Supabase)。publishable key は公開前提のキーで、書き込みはDB側のRLSで制限している。
const SUPABASE_URL = 'https://vyxifovzgvywynneftat.supabase.co';
const SUPABASE_KEY = 'sb_publishable_bRGvLnNyGBym2D4n2yA6LA_5UyD9YZN';

const QUESTIONS = 10;
const LISTEN_SEC = 20;   // 早押しまでの制限時間
const ANSWER_SEC = 6;    // 早押し後に答える制限時間
const MODE_LABEL = { title: '🎵 曲名当て', thumb: '🖼️ サムネ当て' };

const $ = (s) => document.querySelector(s);
const player = $('#player');
const state = { songs: [], mode: 'title', qs: [], i: 0, score: 0, log: [], phase: 'idle', t0: 0, raf: 0, answerTimer: 0 };

const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  window.scrollTo(0, 0);
}
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const thumb = (s) => `thumbs/${s.id}.jpg`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- タイトル ----------
$('#name').value = store.get('name', '');
state.mode = store.get('mode', 'title') === 'thumb' ? 'thumb' : 'title';
function selectMode(m) {
  state.mode = m;
  store.set('mode', m);
  document.querySelectorAll('.mode').forEach((b) => {
    const on = b.dataset.mode === m;
    b.classList.toggle('selected', on);
    b.setAttribute('aria-checked', on);
  });
}
selectMode(state.mode);
document.querySelectorAll('.mode').forEach((b) => b.addEventListener('click', () => selectMode(b.dataset.mode)));
$('#btn-start').addEventListener('click', startGame);
$('#btn-again').addEventListener('click', startGame);
$('#btn-ranking').addEventListener('click', () => openRanking(state.mode));
$('#btn-r-ranking').addEventListener('click', () => openRanking(state.mode));
$('#btn-r-home').addEventListener('click', () => show('screen-title'));
$('#btn-rank-home').addEventListener('click', () => show('screen-title'));

async function loadSongs() {
  if (state.songs.length) return;
  const res = await fetch('songs.json', { cache: 'no-cache' });
  state.songs = await res.json();
}

// ---------- ゲーム ----------
const songsReady = loadSongs().catch((e) => console.error(e));

async function startGame() {
  const name = $('#name').value.trim();
  if (name) store.set('name', name);
  if (!state.songs.length) await songsReady;
  if (!state.songs.length) { alert('曲リストを読み込めませんでした。再読み込みしてください。'); return; }
  state.qs = shuffle(state.songs).slice(0, Math.min(QUESTIONS, state.songs.length));
  // スマホの自動再生制限を解除するため、タップ中に1問目の音声を無音で一度再生しておく
  unlockAudio(`audio/${state.qs[0].id}.mp3`);
  state.i = 0;
  state.score = 0;
  state.log = [];
  $('#q-mode').textContent = MODE_LABEL[state.mode];
  show('screen-quiz');
  nextQuestion();
}

async function nextQuestion() {
  const song = state.qs[state.i];
  state.phase = 'countdown';
  $('#q-no').textContent = `第${state.i + 1}問 / ${state.qs.length}`;
  $('#q-score').textContent = `${state.score} pt`;
  $('#choices').classList.add('hidden');
  $('#answer-timer').classList.add('hidden');
  $('#reveal').classList.add('hidden');
  $('#btn-buzz').classList.remove('hidden', 'pressed');
  $('#btn-buzz').disabled = true;
  $('#timer-bar').style.transform = 'scaleX(1)';
  $('#timer-text').textContent = LISTEN_SEC.toFixed(1);
  $('#eq').classList.remove('playing');

  player.src = `audio/${song.id}.mp3`;
  player.load();
  // 次の問題のサムネを先読み
  state.qs.slice(state.i, state.i + 2).forEach((s) => { new Image().src = thumb(s); });

  for (const n of ['3', '2', '1']) { $('#countdown').textContent = n; await sleep(600); }
  $('#countdown').textContent = '';

  await startPlayback();
  state.phase = 'listening';
  state.t0 = performance.now();
  $('#btn-buzz').disabled = false;
  $('#eq').classList.add('playing');
  tick();
}

function unlockAudio(src) {
  player.src = src;
  player.muted = true;
  const p = player.play();
  const restore = () => { player.pause(); player.muted = false; };
  if (p) p.then(restore, restore); else restore();
}

// 再生できるまで待つ。ブラウザに止められたら「タップして再生」を出し、押されるまで待つ
async function startPlayback() {
  player.muted = false;
  try {
    await player.play();
    return;
  } catch (e) {
    console.warn('play blocked', e);
  }
  const btn = $('#btn-play');
  btn.classList.remove('hidden');
  await new Promise((resolve) => {
    btn.onclick = async () => {
      try {
        player.currentTime = 0;
        await player.play();
        btn.classList.add('hidden');
        resolve();
      } catch (e) {
        console.warn('play failed', e);
        btn.textContent = '▶ もう一度タップ';
      }
    };
  });
}

function tick() {
  cancelAnimationFrame(state.raf);
  if (state.phase !== 'listening') return;
  const t = (performance.now() - state.t0) / 1000;
  const left = Math.max(0, LISTEN_SEC - t);
  $('#timer-bar').style.transform = `scaleX(${left / LISTEN_SEC})`;
  $('#timer-text').textContent = left.toFixed(1);
  if (left <= 0) { finishQuestion(null, LISTEN_SEC); return; }
  state.raf = requestAnimationFrame(tick);
}

function buzz() {
  if (state.phase !== 'listening') return;
  state.phase = 'answering';
  cancelAnimationFrame(state.raf);
  const t = (performance.now() - state.t0) / 1000;
  state.buzzT = t;
  player.pause();
  $('#eq').classList.remove('playing');
  $('#btn-buzz').classList.add('pressed');
  $('#btn-buzz').disabled = true;
  showChoices();
}
$('#btn-buzz').addEventListener('pointerdown', (e) => { e.preventDefault(); buzz(); });

function showChoices() {
  const song = state.qs[state.i];
  const others = shuffle(state.songs.filter((s) => s.id !== song.id && s.title !== song.title)).slice(0, 3);
  const opts = shuffle([song, ...others]);
  const box = $('#choices');
  box.className = 'choices' + (state.mode === 'thumb' ? ' thumbs' : '');
  box.innerHTML = opts.map((s, k) => state.mode === 'thumb'
    ? `<button class="choice" data-id="${s.id}"><img src="${thumb(s)}" alt="選択肢${k + 1}"><span class="num">${k + 1}</span></button>`
    : `<button class="choice" data-id="${s.id}"><span class="num">${k + 1}</span><span>${esc(s.title)}</span></button>`).join('');
  // 早押しボタンと同じ位置に選択肢が出るため、早押しのタップ(指を離した時のclick)が
  // そのまま選択肢に入ってしまう。選択肢の上で新たに押し始めたタップだけを回答として受け付ける。
  state.choicesShownAt = performance.now();
  box.querySelectorAll('.choice').forEach((b) => {
    b.addEventListener('pointerdown', () => {
      if (performance.now() - state.choicesShownAt > 150) b.dataset.armed = '1';
    });
    b.addEventListener('click', (e) => {
      if (b.dataset.armed !== '1') { e.preventDefault(); return; }
      answer(b.dataset.id);
    });
  });
  $('#btn-buzz').classList.add('hidden');
  box.classList.remove('hidden');
  $('#answer-timer').classList.remove('hidden');
  const bar = $('#answer-bar');
  bar.style.transition = 'none';
  bar.style.transform = 'scaleX(1)';
  requestAnimationFrame(() => requestAnimationFrame(() => {
    bar.style.transition = `transform ${ANSWER_SEC}s linear`;
    bar.style.transform = 'scaleX(0)';
  }));
  clearTimeout(state.answerTimer);
  state.answerTimer = setTimeout(() => answer(null), ANSWER_SEC * 1000);
}

function answer(id) {
  if (state.phase !== 'answering') return;
  clearTimeout(state.answerTimer);
  finishQuestion(id, state.buzzT);
}

function points(t) {
  // 0秒で1000点、20秒で200点。正解なら最低200点
  return Math.round(1000 - (800 * Math.min(t, LISTEN_SEC)) / LISTEN_SEC);
}

function finishQuestion(id, t) {
  state.phase = 'reveal';
  cancelAnimationFrame(state.raf);
  const song = state.qs[state.i];
  const ok = id === song.id;
  const p = ok ? points(t) : 0;
  state.score += p;
  state.log.push({ song, ok, p, t: id === null && t >= LISTEN_SEC ? null : t });

  document.querySelectorAll('#choices .choice').forEach((b) => {
    b.disabled = true;
    if (b.dataset.id === song.id) b.classList.add('correct');
    else if (b.dataset.id === id) b.classList.add('wrong');
  });
  $('#answer-timer').classList.add('hidden');
  $('#btn-buzz').classList.add('hidden');
  $('#q-score').textContent = `${state.score} pt`;

  const v = $('#verdict');
  v.className = 'verdict ' + (ok ? 'ok' : 'ng');
  v.textContent = ok ? `⭕ 正解！ +${p} pt（${t.toFixed(2)}秒）` : (id === null ? (t >= LISTEN_SEC ? '⏰ 時間切れ' : '⏰ 回答時間切れ') : '❌ 不正解');
  $('#reveal-thumb').src = thumb(song);
  $('#reveal-title').textContent = song.title;
  $('#reveal-link').href = `https://www.youtube.com/watch?v=${song.id}&t=${Math.floor(song.start)}s`;
  $('#btn-next').textContent = state.i + 1 < state.qs.length ? '次へ' : '結果を見る';
  $('#reveal').classList.remove('hidden');
  $('#reveal').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  $('#eq').classList.add('playing');
  player.play().catch(() => {});
}

$('#btn-next').addEventListener('click', () => {
  player.pause();
  state.i++;
  if (state.i < state.qs.length) nextQuestion();
  else showResult();
});

document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (state.phase === 'listening' && (e.code === 'Space' || e.key === 'Enter')) { e.preventDefault(); buzz(); }
  else if (state.phase === 'answering' && /^[1-4]$/.test(e.key)) {
    const b = document.querySelectorAll('#choices .choice')[+e.key - 1];
    if (b) answer(b.dataset.id);
  } else if (state.phase === 'reveal' && (e.code === 'Space' || e.key === 'Enter') && $('#screen-quiz').classList.contains('active')) {
    e.preventDefault();
    $('#btn-next').click();
  }
});

// ---------- 結果 ----------
async function showResult() {
  state.phase = 'idle';
  const correct = state.log.filter((l) => l.ok).length;
  $('#r-score').textContent = state.score;
  const okTimes = state.log.filter((l) => l.ok).map((l) => l.t);
  const avg = okTimes.length ? (okTimes.reduce((a, b) => a + b, 0) / okTimes.length).toFixed(2) : '-';
  $('#r-detail').textContent = `${MODE_LABEL[state.mode]} ・ ${correct} / ${state.log.length} 問正解 ・ 平均 ${avg} 秒`;
  $('#r-list').innerHTML = state.log.map((l) => `<li><img src="${thumb(l.song)}" alt=""><span class="t">${esc(l.song.title)}</span>
    <span class="p ${l.ok ? 'ok' : 'ng'}">${l.ok ? `+${l.p}` : '×'}</span></li>`).join('');
  show('screen-result');

  const name = ($('#name').value.trim() || 'ななしのベランダー').slice(0, 20);
  const sub = $('#r-submit');
  sub.textContent = 'ランキングに登録中…';
  try {
    const row = await submitScore({ name, mode: state.mode, score: state.score, correct, total: state.log.length });
    const rank = await rankOf(state.mode, state.score);
    state.lastId = row?.id;
    sub.innerHTML = `「${esc(name)}」で登録しました。全期間 <b>${rank}位</b>`;
  } catch (e) {
    console.error(e);
    sub.textContent = 'ランキングに登録できませんでした（通信エラー）';
  }
}

// ---------- ランキング (Supabase REST) ----------
const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` };

async function submitScore(row) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/scores?select=id`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify(row),
  });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json())[0];
}

async function rankOf(mode, score) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/scores?select=id&mode=eq.${mode}&score=gt.${score}`, {
    headers: { ...headers, Prefer: 'count=exact', Range: '0-0' },
  });
  const range = res.headers.get('content-range') || '*/0';
  return Number(range.split('/')[1] || 0) + 1;
}

async function fetchRanking(mode, period) {
  let q = `select=id,name,score,correct,total,created_at&mode=eq.${mode}&order=score.desc,created_at.asc&limit=50`;
  if (period !== 'all') {
    const since = new Date(Date.now() - (period === 'day' ? 1 : 7) * 864e5).toISOString();
    q += `&created_at=gte.${encodeURIComponent(since)}`;
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/scores?${q}`, { headers });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

const rankState = { mode: 'title', period: 'all' };
document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => { rankState.mode = b.dataset.mode; renderRanking(); }));
document.querySelectorAll('.period').forEach((b) => b.addEventListener('click', () => { rankState.period = b.dataset.period; renderRanking(); }));

function openRanking(mode) {
  rankState.mode = mode;
  show('screen-ranking');
  renderRanking();
}

async function renderRanking() {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('selected', b.dataset.mode === rankState.mode));
  document.querySelectorAll('.period').forEach((b) => b.classList.toggle('selected', b.dataset.period === rankState.period));
  const list = $('#ranking-list');
  list.innerHTML = '<li class="empty">読み込み中…</li>';
  try {
    const rows = await fetchRanking(rankState.mode, rankState.period);
    if (!rows.length) { list.innerHTML = '<li class="empty">まだ記録がありません。一番乗りしよう！</li>'; return; }
    list.innerHTML = rows.map((r, k) => {
      const d = new Date(r.created_at);
      return `<li class="${r.id === state.lastId ? 'me' : ''}"><span class="rk">${k + 1}</span>
        <span class="nm">${esc(r.name)}<small>${r.correct}/${r.total}問正解 ・ ${d.getMonth() + 1}/${d.getDate()}</small></span>
        <span class="sc">${r.score}</span></li>`;
    }).join('');
  } catch (e) {
    console.error(e);
    list.innerHTML = '<li class="empty">ランキングを読み込めませんでした</li>';
  }
}
