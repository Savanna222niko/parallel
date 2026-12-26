'use strict';
const $ = (s) => document.querySelector(s);
const fmt = (s) => { if (!isFinite(s) || s < 0) s = 0; return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };

$('#m-compact').innerHTML = ICONS.compact;
$('#m-lyrics').innerHTML = ICONS.lyrics;
$('#m-art').innerHTML = ICONS.artMode;
$('#m-ontop').innerHTML = ICONS.pin;
$('#min').innerHTML = ICONS.minus;
$('#close').innerHTML = ICONS.close;
$('#prev').innerHTML = ICONS.prev;
$('#next').innerHTML = ICONS.next;
$('#play').innerHTML = ICONS.play;

let state = null, lines = [], curKey = '', curLine = -1, mode = 'compact';
let onTop = true;

function setMode(m) {
  mode = m;
  document.body.className = 'mode-' + m;
  for (const k of ['compact', 'lyrics', 'art']) $('#m-' + k).classList.toggle('active', k === m);
  window.api.setMiniMode(m);
}
$('#m-compact').addEventListener('click', () => setMode('compact'));
$('#m-lyrics').addEventListener('click', () => setMode('lyrics'));
$('#m-art').addEventListener('click', () => setMode('art'));
$('#m-ontop').addEventListener('click', () => {
  onTop = !onTop;
  $('#m-ontop').classList.toggle('on', onTop);
  window.api.setMiniTop(onTop);
});
$('#m-ontop').classList.add('on');
$('#min').addEventListener('click', () => window.api.minSelf());
$('#close').addEventListener('click', () => window.api.closeSelf());
window.api.onForceMode(setMode);

$('#prev').addEventListener('click', () => window.api.sendCmd({ a: 'prev' }));
$('#next').addEventListener('click', () => window.api.sendCmd({ a: 'next' }));
$('#play').addEventListener('click', () => window.api.sendCmd({ a: 'toggle' }));
$('#seek').addEventListener('pointerdown', (e) => {
  const r = $('#seek').getBoundingClientRect();
  window.api.sendCmd({ a: 'seek', p: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) });
});
$('#lyrics').addEventListener('click', (e) => {
  const line = e.target.closest('.lline');
  if (!line || !line.dataset.time || !state || !(state.dur > 0)) return;
  const t = Number(line.dataset.time);
  if (Number.isFinite(t)) window.api.sendCmd({ a: 'seek', p: Math.max(0, Math.min(1, t / state.dur)) });
});

function renderLyrics() {
  const box = $('#lyrics');
  box.innerHTML = '';
  if (!lines.length) {
    box.innerHTML = '<div class="nolyric">暂无歌词<br>本地歌曲可在文件旁放置同名 .lrc 文件</div>';
    renderMiniLyric(-1);
    return;
  }
  lines.forEach((l, i) => {
    const d = document.createElement('div');
    d.className = 'lline'; d.textContent = l.text; d.dataset.i = i;
    if (l.t >= 0) d.dataset.time = String(l.t);
    box.appendChild(d);
  });
  curLine = -1;
  renderMiniLyric(-1);
}
function renderMiniLyric(idx) {
  const box = $('#mini-lyric'), cur = $('#ml-cur'), next = $('#ml-next');
  if (!lines.length) {
    box.classList.add('empty');
    cur.textContent = ''; next.textContent = '';
    return;
  }
  box.classList.remove('empty');
  const i = idx >= 0 ? idx : 0;
  cur.textContent = (lines[i] && lines[i].text) || '';
  next.textContent = (lines[i + 1] && lines[i + 1].text) || '';
}

window.api.onState((s) => {
  state = s;
  $('#title').textContent = s.title;
  $('#artist').textContent = s.artist + (s.album ? ' — ' + s.album : '');
  const cov = s.cover;
  $('#cover').style.backgroundImage = cov ? `url("${cov}")` : 'none';
  $('#bg').style.backgroundImage = cov ? `url("${cov}")` : 'none';
  $('#bg').classList.toggle('show', !!cov);
  $('#art-img').src = cov || '';
  $('#play').innerHTML = s.paused ? ICONS.play : ICONS.pause;
  $('#cur').textContent = fmt(s.time);
  $('#dur').textContent = fmt(s.dur);
  $('#fill').style.width = (s.dur > 0 ? s.time / s.dur * 100 : 0) + '%';

  const key = s.title + '|' + s.artist;
  if (key !== curKey) { curKey = key; lines = parseLrc(s.lrc); renderLyrics(); }
  const idx = lineAt(lines, s.time);
  renderMiniLyric(idx);
  if (idx !== curLine && idx >= 0) {
    curLine = idx;
    const box = $('#lyrics');
    [...box.children].forEach((el, i) => el.classList.toggle('cur', i === idx));
    const el = box.children[idx];
    if (el && mode === 'lyrics') box.scrollTop = el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2;
  }
});

setMode('compact');