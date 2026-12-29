{
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const MODES = [
  { id: 'words', name: 'A few words', max: 8, hint: 'up to 8', size: 46 },
  { id: 'sentence', name: 'One sentence', max: 22, hint: 'up to 22', size: 34 },
  { id: 'short', name: 'Short page', max: 42, hint: 'about 30', size: 27, pack: true },
  { id: 'long', name: 'Long page', max: 80, hint: 'about 55', size: 21, pack: true },
];

/* ---------- Saved state ---------- */
const KEY = 'tinypages:v1';
const S = Object.assign({ cur: null, mode: 'short', zoom: 0, look: 'auto', sound: false, side: 'right', flip: false, goal: 10, wpm: 220, pos: {}, marks: {}, days: {}, hidden: [] },
  (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })());
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };

const mem = new Map();
const db = new Promise(res => {
  try {
    const r = indexedDB.open('tinypages', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('books', { keyPath: 'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => res(null);
  } catch { res(null); }
});
const store = async (mode, fn) => {
  const d = await db; if (!d) return null;
  return new Promise((res, rej) => { const t = d.transaction('books', mode), q = fn(t.objectStore('books')); t.oncomplete = () => res(q.result); t.onerror = t.onabort = () => rej(t.error); });
};
const Books = {
  async all() { const saved = await store('readonly', s => s.getAll()).catch(() => null) || []; return [...samples().filter(b => !S.hidden.includes(b.id)), ...mem.values(), ...saved]; },
  async get(id) { return samples().find(b => b.id === id) || mem.get(id) || await store('readonly', s => s.get(id)).catch(() => null); },
  async put(b) { try { if (!await db) throw 0; await store('readwrite', s => s.put(b)); return true; } catch { mem.set(b.id, b); return false; } },
  async del(id) { mem.delete(id); await store('readwrite', s => s.delete(id)).catch(() => {}); },
};

/* ---------- Splitting text into tiny pages ---------- */
const wc = t => t.split(' ').length;
const seg = Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'sentence' }) : null;
const ABBR = /(?:^|[\s("“])(?:Mr|Mrs|Ms|Dr|St|Prof|Sr|Jr|vs|etc|e\.g|i\.e|No|Vol|[A-Z])\.$/;
const JOIN = /^(and|but|or|so|for|which|that|who|when|while|because|as|if|then|than|with|to|of|in|into|from|at|by|on|where|after|before|אבל|או|כי|אשר|אם|של|על|עם)$/i;

// Word counts of each sentence in a paragraph
function sentences(t) {
  const out = []; let n = 0, tail = '';
  const parts = seg ? [...seg.segment(t)].map(s => s.segment) : t.split(/(?<=[.!?…]["”’']?\s)/);
  for (const p of parts) {
    n += (p.match(/ /g) || []).length; tail += p;
    if (/\s$/.test(p) && !ABBR.test(tail.trim())) { out.push(n); n = 0; tail = ''; }
  }
  if (tail) out.push(n + 1);
  return out.filter(Boolean);
}
// Cuts a long sentence into even pieces, at commas and joining words where it can
function pieces(ws, max) {
  const out = []; let at = 0;
  while (ws.length - at > max) {
    const left = ws.length - at, k = Math.ceil(left / max), aim = left / k;
    let best = Math.ceil(aim), top = -1e9;
    for (let i = Math.max(1, left - (k - 1) * max, Math.floor(aim * .55)); i <= Math.min(max, left - 1); i++) {
      const w = ws[at + i - 1], score = (/[,;:—–)…]["”’']?$/.test(w) ? 5 : JOIN.test(ws[at + i]) ? 2.5 : 0) - (JOIN.test(w) ? 3 : 0) - Math.abs(i - aim) / aim * 6;
      if (score > top) { top = score; best = i; }
    }
    out.push(best); at += best;
  }
  out.push(ws.length - at);
  return out;
}
function paginate(ch, mode) {
  const out = []; let w = 0, page = null;
  const push = () => { if (page) out.push(page); page = null; };
  for (const b of ch.blocks) {
    const ws = b.t.split(' ');
    if (b.h) { push(); out.push({ w, n: ws.length, parts: [{ t: b.t, h: 1 }] }); w += ws.length; continue; }
    let i = 0;
    const sizes = [];
    for (const s of sentences(b.t)) sizes.push(...pieces(ws.slice(i, i += s), mode.max));
    i = 0;
    for (const n of sizes) {
      const t = ws.slice(i, i + n).join(' ');
      const tiny = page && (page.n < 4 || n < 3) && i > 0;
      if (page && page.n + n <= mode.max && (mode.pack || tiny)) {
        if (i > 0) page.parts.at(-1).t += ' ' + t; else page.parts.push({ t });
        page.n += n;
      } else { push(); page = { w, n, parts: [{ t }] }; }
      i += n; w += n;
    }
    if (!mode.pack) push();
  }
  push();
  return out;
}

/* ---------- Books ---------- */
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff]/g;
function prepare(b, id) {
  const chapters = b.chapters.map((c, i) => ({ ...c, title: c.title || (c.part ? 'Part ' + c.part : i ? 'Section ' + (i + 1) : 'Beginning'), n: c.blocks.reduce((m, x) => m + wc(x.t), 0) }));
  const probe = chapters.slice(0, 12).flatMap(c => c.blocks.slice(0, 30)).map(x => x.t).join('').slice(0, 6000);
  const front = /contents|copyright|title page|cover|dedication|acknowledg|also by|praise|opening|colophon|^beginning$|תוכן|זכויות/i;
  let start = chapters.findIndex(c => c.n > 250 && !front.test(c.title));
  if (start < 0) start = 0;
  return { id, title: b.title, author: b.author, cover: b.cover || null, chapters, words: chapters.reduce((m, c) => m + c.n, 0), rtl: (probe.match(RTL) || []).length > probe.length * .3, start };
}
let sampleCache;
const samples = () => sampleCache ||= SAMPLES.map(s => prepare({ ...s, chapters: s.chapters.map(c => ({ title: c.title, blocks: c.text.split('\n').map(t => ({ t, h: 0 })) })) }, s.id));
const before = (b, c) => b.chapters.slice(0, c).reduce((m, x) => m + x.n, 0);
const progress = b => { const p = S.pos[b.id]; return !p ? 0 : p.end ? 1 : (before(b, p.c) + p.w) / b.words; };
const mins = w => { const m = Math.max(1, Math.round(w / S.wpm)); return m < 90 ? m + ' min' : (m / 60).toFixed(m < 600 ? 1 : 0).replace('.0', '') + ' hours'; };

/* ---------- Days ---------- */
const dayKey = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const back = n => { const d = new Date(); d.setHours(12); d.setDate(d.getDate() - n); return d; };
const today = () => S.days[dayKey()] ||= { s: 0, p: 0 };
const hit = k => (S.days[k]?.s || 0) >= S.goal * 60;
function streak() { let n = hit(dayKey()) ? 1 : 0; for (let i = 1; hit(dayKey(back(i))); i++) n++; return n; }

/* ---------- Toast ---------- */
let toastT;
function toast(msg, act, fn) {
  const t = $('toast'); ($('reader').hidden ? document.body : $('stage')).append(t);
  t.firstElementChild.textContent = msg; t.lastElementChild.textContent = act || '';
  t.lastElementChild.onclick = () => { t.hidden = true; fn?.(); };
  t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, act ? 6000 : 4500);
}

/* ---------- Library ---------- */
// Cloth and lettering colours for the bindings; each book keeps the one it is first given
const CLOTH = [['#e0a92e', '#2b1c00'], ['#7d2433', '#fbe6df'], ['#8dbccb', '#0b2833'], ['#e79c93', '#3d0f14'], ['#2d5597', '#eaf1fd'], ['#e4e3cf', '#1c2a22'], ['#603b69', '#f6e9f8']];
function clothOf(id) {
  S.cloth ||= {}; if (!(id in S.cloth)) { S.cloth[id] = Object.keys(S.cloth).length % CLOTH.length; save(); }
  return S.cloth[id];
}
async function library() {
  $('reader').hidden = true; $('library').hidden = false; look();
  const all = (await Books.all()).sort((a, b) => (S.pos[b.id]?.at || 0) - (S.pos[a.id]?.at || 0));
  const cur = all.find(b => b.id === S.cur) || all[0];
  $('resume').hidden = !cur;
  if (cur) {
    const p = S.pos[cur.id] || { c: cur.start, w: 0 }, ch = cur.chapters[p.c], pages = paginate(ch, MODES[2]);
    const i = Math.max(0, pages.findLastIndex(x => x.w <= p.w)), at = pages[i].parts[0].h && pages[i + 1] || pages[i];
    $('snip').textContent = at.parts.map(x => x.t).join(' '); $('resume').dir = cur.rtl ? 'rtl' : 'ltr';
    $('resumeTrack').firstChild.style.width = (S.pos[cur.id] ? (at.w + at.n) / ch.n * 100 : 0) + '%';
    $('resumeChap').textContent = ch.title; $('resumeGo').textContent = p.end ? 'Read again' : S.pos[cur.id] ? 'Continue' : 'Start';
    $('resume').classList.toggle('rtl', cur.rtl); $('resume').onclick = () => open(cur.id);
  }
  const n = streak(), m = Math.floor(today().s / 60);
  $('mins').textContent = m + ' of ' + S.goal + ' minutes today' + (n > 1 ? ', ' + n + ' days in a row' : '');
  $('days').ariaLabel = 'Minutes read in the last seven days';
  $('days').replaceChildren(...[6, 5, 4, 3, 2, 1, 0].map(i => {
    const d = back(i), bar = el('i'); bar.style.setProperty('--h', Math.min(100, (S.days[dayKey(d)]?.s || 0) / S.goal / .6) + '%');
    return el('span', { className: i ? '' : 'now' }, bar, d.toLocaleDateString('en', { weekday: 'narrow' }));
  }));
  $('edit').hidden = !all.length; if (!all.length) editing(false);
  $('books').hidden = !all.length;
  $('books').replaceChildren(...all.map(b => {
    const p = progress(b), k = clothOf(b.id), li = el('li', { dir: b.rtl ? 'rtl' : 'ltr' });
    const thick = Math.round(Math.min(98, 56 + Math.sqrt(b.words) / 8));
    for (const [n, v] of [['--cloth', CLOTH[k][0]], ['--foil', CLOTH[k][1]], ['--thick', thick + 'px'], ['--lines', 2], ['--w', 100 - k * 5 % 8 + '%'], ['--x', k * 3 % 4 + '%'], ['--at', p]]) li.style.setProperty(n, v);
    const o = el('button', { className: 'spine', onclick: () => open(b.id) }, el('span', {}, el('strong', { textContent: b.title, dir: 'auto' })), el('small', { textContent: p >= 1 ? 'Finished' : mins(b.words * (1 - p)) + (p ? ' left' : ''), dir: 'ltr' }));
    const d = el('button', { className: 'del', ariaLabel: 'Remove ' + b.title, onclick: () => remove(b) });
    d.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    li.append(o, d); if (p > 0 && p < 1) li.append(el('i', { className: 'ribbon' }));
    return li;
  }));
}
function editing(on) { $('books').classList.toggle('editing', on); $('edit').textContent = on ? 'Done' : 'Remove'; $('edit').setAttribute('aria-pressed', on); }
$('edit').onclick = () => editing(!$('books').classList.contains('editing'));
async function remove(b) {
  const isSample = b.id.startsWith('sample-');
  if (isSample) S.hidden.push(b.id); else await Books.del(b.id);
  save(); library();
  toast('Removed ' + b.title.slice(0, 30), 'Undo', async () => { if (isSample) S.hidden = S.hidden.filter(x => x !== b.id); else await Books.put(b); save(); library(); });
}
async function add(files) {
  let last = null; const errs = [];
  for (const f of files) {
    $('busy').textContent = 'Opening ' + f.name;
    try {
      const b = prepare(await Parse.file(f, p => $('busy').textContent = 'Reading PDF, ' + Math.round(p * 100) + '%'), 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
      const twin = (await Books.all()).find(x => x.title === b.title && x.words === b.words && !x.id.startsWith('sample-'));
      if (twin) { last = twin; continue; }
      if (!await Books.put(b)) errs.push('This browser would not save the book, so it stays only until you close the app.');
      last = b;
    } catch (e) { console.error(e); errs.push(e.friendly ? e.message : f.name + ' could not be opened.'); }
  }
  $('busy').textContent = '';
  navigator.storage?.persist?.().catch(() => {});
  if (last && files.length === 1) await open(last.id); else await library();
  if (errs.length) toast(errs[0]);
}
$('fileIn').onchange = async e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) add(f); };
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer.files.length) add([...e.dataTransfer.files]); });
const draft = { get: () => { try { return sessionStorage.getItem('tp-draft') || ''; } catch { return ''; } }, set: v => { try { sessionStorage.setItem('tp-draft', v); } catch {} } };
$('pasteText').value = draft.get(); $('pasteText').oninput = e => draft.set(e.target.value);
$('pasteOpen').onclick = () => $('paste').showModal();
$('pasteNo').onclick = () => $('paste').close();
$('pasteYes').onclick = async () => {
  const t = $('pasteText').value; if (!t.trim()) return $('pasteText').focus();
  let b; try { b = prepare(Parse.text(t, $('pasteTitle').value.trim() || t.trim().split(/\s+/).slice(0, 6).join(' ')), 'b' + Date.now().toString(36)); } catch (e) { return toast(e.message); }
  await Books.put(b); $('paste').close(); $('pasteText').value = $('pasteTitle').value = ''; draft.set(''); open(b.id);
};

/* ---------- Reader ---------- */
let B = null, C = 0, P = [], I = 0, shown = 0, run = 0;
const mode = () => MODES.find(m => m.id === S.mode) || MODES[2];
const pos = () => S.pos[B.id];

async function open(id) {
  const b = await Books.get(id); if (!b) return library();
  B = b; S.cur = id; run = 0;
  let p = S.pos[id]; if (!p || p.end) p = S.pos[id] = { c: p?.end ? 0 : b.start, w: 0 };
  $('library').hidden = true; $('reader').hidden = false; $('toast').hidden = true; closeSheet(); $('done').hidden = true;
  $('stage').classList.toggle('rtl', b.rtl); turn();
  const k = CLOTH[clothOf(id)], root = document.documentElement.style; root.setProperty('--cloth', k[0]); root.setProperty('--foil', k[1]);
  load(p.c, p.w);
}
function load(c, w, dir) {
  C = Math.min(Math.max(c, 0), B.chapters.length - 1); P = paginate(B.chapters[C], mode());
  I = Math.max(0, P.findLastIndex(p => p.w <= w)); show(dir);
}
function show(dir) {
  const p = P[I], ch = B.chapters[C], t = $('text');
  S.pos[B.id] = { c: C, w: p.w, at: Date.now() }; save();
  t.replaceChildren(...p.parts.map(x => el('p', { textContent: x.t, className: x.h ? 'h' : '', dir: 'auto' })));
  t.className = mode().max <= 8 || p.n <= 8 ? 'short' : '';
  fit();
  if (dir) { void t.offsetWidth; t.classList.add(dir > 0 ? 'in' : 'back'); t.style.setProperty('--d', (dir > 0) !== B.rtl ? '14px' : '-14px'); }
  $('chap').textContent = ch.title;
  const frac = (p.w + p.n) / ch.n;
  $('track').style.setProperty('--p', frac * 100 + '%');
  $('left').textContent = mins(ch.n - p.w) + ' left in this chapter';
  $('pct').textContent = Math.floor((before(B, C) + p.w + p.n) / B.words * 100) + '% of the book';
  $('count').textContent = run;
  $('prev').style.opacity = I || C ? 1 : .3; $('sizeName').textContent = mode().name;
  $('mark').setAttribute('aria-pressed', !!markHere());
  shown = performance.now();
}
function fit() {
  const box = $('page'), t = $('text'); if (!box.clientHeight) return;
  t.style.width = '';
  const scale = Math.min(1.35, Math.max(.85, box.clientHeight / 285));
  let s = Math.round((mode().size + S.zoom * 2) * scale);
  do t.style.fontSize = s + 'px'; while ((t.offsetHeight > box.clientHeight - 6 || t.scrollWidth > t.clientWidth) && --s > 11);
  // Narrow the block to its longest line, so left-aligned text still sits in the middle
  let a = 1e9, z = -1e9; const r = document.createRange();
  for (const p of t.children) { r.selectNodeContents(p.firstChild); for (const x of r.getClientRects()) { a = Math.min(a, turned ? x.top : x.left); z = Math.max(z, turned ? x.bottom : x.right); } }
  if (z > a) t.style.width = Math.ceil(z - a) + 2 + 'px';
}
function count() {
  const p = P[I], want = p.n / S.wpm * 60, took = (performance.now() - shown) / 1000;
  const d = today(); d.s += Math.min(took, want * 2.5 + 4); d.p++;
  if (p.n > 7 && took > want * .35 && took < want * 3) S.wpm = Math.round(Math.min(600, Math.max(80, S.wpm * .95 + p.n / took * 60 * .05)));
  const was = d.g; if (!was && d.s >= S.goal * 60) { d.g = 1; toast(S.goal + ' minutes today. Goal reached.'); }
}
function next() {
  if (!$('done').hidden || !$('sheet').hidden) return;
  count(); run++; click();
  if (I < P.length - 1) { I++; show(1); if (run % 10 === 0) pop(); return; }
  const last = C === B.chapters.length - 1, ch = B.chapters[C];
  S.pos[B.id] = last ? { c: C, w: P[I].w, end: 1, at: Date.now() } : { c: C + 1, w: 0, at: Date.now() }; save();
  $('toast').hidden = true;
  $('doneTitle').textContent = last ? 'You finished the book' : 'Chapter done';
  $('doneLine').textContent = ch.n.toLocaleString('en') + ' words read. ' + Math.floor(today().s / 60) + ' of ' + S.goal + ' minutes today.';
  $('doneNext').textContent = last ? '' : 'Next: ' + B.chapters[C + 1].title + ', ' + mins(B.chapters[C + 1].n);
  $('go').hidden = last; $('stop').textContent = last ? 'Back to your books' : 'Stop here';
  // One mark per chapter, grouped when a book has very many
  const total = B.chapters.length, marks = Math.min(total, 40), here = Math.floor(C / total * marks);
  $('doneBar').hidden = total < 2;
  $('doneBar').replaceChildren(...Array.from({ length: marks }, (_, i) => el('i', { className: i < here ? 'read' : i === here ? 'at' : '' })));
  $('done').hidden = false;
}
function prev() {
  if (!$('done').hidden) { $('done').hidden = true; load(C, P[I].w); return; }
  if (I > 0) { I--; show(-1); } else if (C > 0) load(C - 1, 1e9, -1);
}
$('go').onclick = () => { $('done').hidden = true; load(C + 1, 0, 1); };
$('stop').onclick = $('home').onclick = () => library();
function pop() { const n = $('next'); n.classList.remove('pop'); void n.offsetWidth; n.classList.add('pop'); }

let ac;
function click() {
  navigator.vibrate?.(8);
  if (!S.sound) return;
  try {
    ac ||= new (window.AudioContext || window.webkitAudioContext)(); ac.resume();
    const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.type = 'triangle'; o.frequency.setValueAtTime(run % 10 ? 420 : 740, t); o.frequency.exponentialRampToValueAtTime(140, t + .05);
    g.gain.setValueAtTime(.18, t); g.gain.exponentialRampToValueAtTime(.001, t + .06);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + .07);
  } catch {}
}

/* Orientation: turned means the stage is drawn a quarter turn round on an upright phone */
let turned = false;
const installed = navigator.standalone || matchMedia('(display-mode:standalone)').matches;
if (installed) document.documentElement.dataset.installed = '';
// Colours the area behind the page and tells the phone which colour that is
function ground() {
  const root = document.documentElement;
  root.dataset.ground = $('reader').hidden || !turned ? 'room' : $('done').hidden ? 'page' : 'cloth';
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(root).backgroundColor;
}
new MutationObserver(ground).observe($('done'), { attributes: true, attributeFilter: ['hidden'] });
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', ground);
function turn() {
  turned = innerHeight > innerWidth && innerWidth < 600 && matchMedia('(pointer:coarse)').matches;
  const gap = screen.height - innerHeight;
  $('stage').style.setProperty('--short', (turned && installed && gap > 0 && gap < 120 ? gap : 0) + 'px');
  // Which end of the page the camera island is at. Upright it is the top of the phone; on its side, ask which way.
  const angle = window.orientation ?? screen.orientation?.angle ?? 0;
  const right = turned ? S.flip : angle === -90 || angle === 270, sideways = innerWidth > innerHeight && Math.abs(angle) % 180 === 90;
  $('stage').classList.toggle('isl-r', (turned || sideways) && right); $('stage').classList.toggle('isl-l', (turned || sideways) && !right);
  $('stage').classList.toggle('turned', turned); $('stage').classList.toggle('flip', turned && S.flip);
  // Next sits on the side the book reads towards, back on the other
  $('stage').classList.toggle('left', (S.side === 'left') !== !!B?.rtl);
  ground();
}
const relay = () => { turn(); if (B && !$('reader').hidden) fit(); };
addEventListener('resize', relay); addEventListener('pageshow', relay);
new ResizeObserver(relay).observe($('reader'));
document.fonts?.ready.then(() => { if (B && !$('reader').hidden) fit(); });

// Screen movement, in the stage's own directions
const local = (dx, dy) => !turned ? [dx, dy] : S.flip ? [-dy, dx] : [dy, -dx];
let down = null, swallow = false;
$('page').onpointerdown = e => { down = { x: e.clientX, y: e.clientY }; $('page').setPointerCapture?.(e.pointerId); };
$('page').onpointercancel = () => down = null;
$('page').onpointerup = e => {
  if (!down) return;
  const [dx, dy] = local(e.clientX - down.x, e.clientY - down.y); down = null;
  if (Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(dy)) return (dx < 0) !== B.rtl ? next() : prev();
  if (Math.hypot(dx, dy) > 24) return;
  const r = $('page').getBoundingClientRect();
  const f = !turned ? (e.clientX - r.left) / r.width : S.flip ? (r.bottom - e.clientY) / r.height : (e.clientY - r.top) / r.height;
  ($('stage').classList.contains('left') ? 1 - f : f) < .28 ? prev() : next();
};
for (const [n, act] of [[$('next'), next], [$('prev'), prev]]) {
  n.onpointerdown = e => { if (e.button) return; n.classList.add('down'); n.dataset.ptr = 1; act(); };
  n.onpointerup = n.onpointercancel = n.onpointerleave = () => n.classList.remove('down');
  n.onclick = e => { if (e.detail === 0 || !n.dataset.ptr) act(); delete n.dataset.ptr; };
}
addEventListener('keydown', e => {
  if ($('reader').hidden || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape' && !$('sizes').hidden) return closeSizes();
  if (e.key === 'Escape') return $('sheet').hidden ? library() : closeSheet();
  if (!$('sheet').hidden || !$('done').hidden) return;
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); (e.key === 'ArrowRight') !== B.rtl ? next() : prev(); }
  else if (e.key === ' ' && !/BUTTON/.test(document.activeElement.tagName)) { e.preventDefault(); next(); }
});
document.addEventListener('visibilitychange', () => { shown = performance.now(); });

/* ---------- Length picker, settings, contents ---------- */
function setMode(id) { S.mode = id; save(); load(C, P[I].w); }
const mini = m => { const n = el('span', { className: 'mini' }); n.append(...Array.from({ length: [1, 2, 3, 4][MODES.indexOf(m)] }, () => el('i'))); return n; };
function closeSizes() { $('sizes').hidden = true; $('size').setAttribute('aria-expanded', 'false'); }
$('size').onclick = () => {
  if (!$('sizes').hidden) return closeSizes();
  $('sizes').replaceChildren(...MODES.map(m => {
    const b = el('button', { onclick: () => { closeSizes(); setMode(m.id); $('size').focus({ preventScroll: true }); } }, mini(m), el('span', { textContent: m.name }), el('small', { textContent: m.hint + ' words' }));
    b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(m.id === S.mode)); return b;
  }));
  $('sizes').hidden = false; $('size').setAttribute('aria-expanded', 'true');
};
// A tap anywhere else only closes the menu
$('stage').addEventListener('pointerdown', e => { if (!$('sizes').hidden && !e.target.closest('#sizes,#size')) { e.stopPropagation(); e.preventDefault(); closeSizes(); swallow = true; setTimeout(() => swallow = false, 400); } }, true);
$('stage').addEventListener('click', e => { if (swallow) { e.stopPropagation(); swallow = false; } }, true);
function look() { if (S.look === 'auto') delete document.documentElement.dataset.look; else document.documentElement.dataset.look = S.look; ground(); }
function openSheet(title, ...kids) { $('sheetTitle').textContent = title; $('sheetBody').replaceChildren(...kids); $('sheet').hidden = false; $('sheetBody').scrollTop = 0; }
function closeSheet() { closeSizes(); $('sheet').hidden = true; shown = performance.now(); }
$('sheetClose').onclick = closeSheet;
function settings() {
  const top = $('sheet').hidden ? 0 : $('sheetBody').scrollTop;
  const row = (name, key, opts, after) => el('div', { className: 'set' }, el('span', { textContent: name }), el('div', { className: 'seg', role: 'group', ariaLabel: name },
    ...opts.map(([v, label]) => el('button', { textContent: label, ariaPressed: String(S[key] === v), onclick: () => { S[key] = v; save(); after?.(); settings(); } }))));
  openSheet('Reading settings',
    row('Length', 'mode', MODES.map(m => [m.id, m.name]), () => load(C, P[I].w)),
    row('Text size', 'zoom', [[-2, 'Small'], [0, 'Medium'], [2, 'Large'], [4, 'Huge']], fit),
    row('Look', 'look', [['auto', 'Match phone'], ['light', 'Light'], ['dark', 'Dark']], look),
    row('Next and back', 'side', [['right', 'Normal'], ['left', 'Swapped']], () => { turn(); fit(); }),
    row('Hold the phone', 'flip', [[false, 'Turned left'], [true, 'Turned right']], turn),
    row('Click sound', 'sound', [[false, 'Off'], [true, 'On']], click),
    row('Daily goal', 'goal', [[5, '5 min'], [10, '10 min'], [20, '20 min'], [30, '30 min']]),
    ...(hosted ? [el('div', { className: 'set' }, el('span', { textContent: 'App version ' + VERSION }), el('div', { className: 'seg' }, el('button', { textContent: 'Get the latest', onclick: refresh })))] : []));
  $('sheetBody').scrollTop = top;
}
$('opts').onclick = settings;
const markHere = () => (S.marks[B.id] || []).find(m => m.c === C && m.w >= P[I].w && m.w < P[I].w + P[I].n);
$('mark').onclick = () => {
  const list = S.marks[B.id] ||= [], m = markHere();
  if (m) list.splice(list.indexOf(m), 1); else list.push({ c: C, w: P[I].w, t: P[I].parts.map(x => x.t).join(' ').slice(0, 91).replace(/^(.{70,90})\s.*$/, '$1…') });
  save(); $('mark').setAttribute('aria-pressed', !m);
};
function jump(c, w) {
  const from = { c: C, w: P[I].w }; closeSheet(); load(c, w);
  toast('Moved to ' + B.chapters[c].title.slice(0, 28), 'Go back', () => load(from.c, from.w));
}
$('where').onclick = () => {
  const list = el('div', { className: 'list' }), marks = S.marks[B.id] || [];
  const item = (t, side, on, fn) => el('button', { className: on ? 'on' : '', onclick: fn }, el('span', { textContent: t, dir: 'auto' }), el('span', { textContent: side }));
  if (marks.length) list.append(el('h2', { textContent: 'Bookmarks' }), ...marks.map(m => item(m.t, B.chapters[m.c]?.title.slice(0, 24) || '', false, () => jump(m.c, m.w))), el('h2', { textContent: 'Chapters' }));
  list.append(...B.chapters.map((c, i) => item(c.title, mins(c.n), i === C, () => jump(i, 0))));
  openSheet(B.title.slice(0, 48), list);
  list.querySelector('.on')?.scrollIntoView({ block: 'center' });
};

/* ---------- Start: straight to the last page ---------- */
look();
if (!S.cur) S.cur = SAMPLES[0].id;
open(S.cur);
/* ---------- Updates ---------- */
const VERSION = 7, hosted = 'serviceWorker' in navigator && !/claude/.test(location.hostname);
const busy = () => $('paste').open || $('busy').textContent;
let ready = false, reg = null;
const swap = () => { if (ready && !busy()) { ready = false; location.reload(); } };
// The version on the site, or 0 when offline
const latest = () => fetch('sw.js?' + Date.now(), { cache: 'no-store' }).then(r => r.text()).then(t => +(t.match(/VERSION = (\d+)/)?.[1] || 0)).catch(() => 0);
// Drops the stored copy of the app and loads it again. Books and places are kept somewhere else and stay.
async function refresh() {
  if (!await latest()) return toast('You are offline. Connect and try again.');
  for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
  for (const k of await caches.keys()) if (/^tinypages-/.test(k)) await caches.delete(k);
  location.reload();
}
let lookedAt = 0;
async function checkUpdate() {
  if (Date.now() - lookedAt < 30000) return; lookedAt = Date.now();
  if (await latest() <= VERSION) return;
  reg?.update().catch(() => {});
  // If the quiet update has not landed soon, offer it by hand
  setTimeout(() => toast('A new version is ready.', 'Update', refresh), 8000);
}
if (hosted) {
  const sw = navigator.serviceWorker, had = !!sw.controller;
  sw.register('sw.js').then(r => { reg = r; checkUpdate(); }).catch(() => {});
  sw.ready.then(r => r.active.postMessage('libraries')).catch(() => {});
  sw.addEventListener('controllerchange', () => { if (!had) return; ready = true; if (performance.now() < 15000 || !$('library').hidden) swap(); });
  document.addEventListener('visibilitychange', () => document.hidden ? swap() : checkUpdate());
}
window.__tp = { paginate, MODES, state: S, book: () => B, page: () => P[I], Parse };
}
