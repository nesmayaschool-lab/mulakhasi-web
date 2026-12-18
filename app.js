const STOP = new Set([
  'في','من','على','إلى','عن','أن','إن','التي','الذي','هذا','هذه','مع','كان','كانت',
  'أو','ثم','قد','لا','ما','هو','هي','كل','بين','عند','لكن','حيث','كما',
  'the','and','of','is','to','in','that','with','a','an','are','for','on','as','by','it','this'
].map(w => norm(w)));

const LANG_PACKS = {
  ara: 'ara+eng', urd: 'urd+ara', eng: 'eng', fra: 'fra+eng', spa: 'spa+eng',
  deu: 'deu+eng', tur: 'tur+eng', por: 'por+eng', ind: 'ind+eng'
};
const LANG_NAMES = {
  ara: 'العربية', urd: 'الأردية', eng: 'الإنجليزية', fra: 'الفرنسية', spa: 'الإسبانية',
  deu: 'الألمانية', tur: 'التركية', por: 'البرتغالية', ind: 'الإندونيسية'
};
const NEEDS_RERUN = ['fra','spa','deu','tur','por','ind','urd'];
const LATIN_STOP = {
  eng: ['the','and','of','is','to','in','that','with','are','this','for'],
  fra: ['le','la','les','et','des','est','une','que','dans','pour','avec'],
  spa: ['el','los','las','y','es','una','del','por','para','con','que'],
  deu: ['der','die','und','ist','das','nicht','mit','ein','eine','auf','zu'],
  tur: ['ve','bir','bu','için','ile','olan','daha','çok','da','de'],
  por: ['não','uma','para','com','são','você','também','mais','os','das'],
  ind: ['yang','dan','itu','dengan','untuk','tidak','ini','adalah','di','ke']
};

const MAX_SIDE = 1200;
const OCR_TIMEOUT_MS = 120000;
const DEF = /^(.{2,40}?)\s+(هو|هي|يعني|تعني|is|are|means)\s+(.{5,})$/i;

function norm(s) {
  return s.replace(/[\u064B-\u065F\u0670]/g, '')
          .replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
          .toLowerCase();
}
function clean(w) { return w.replace(/[^\u0621-\u064A\u0030-\u0039A-Za-z]/g, ''); }
function sentences(t) {
  return t.split(/[.!?؟\n]+/).map(s => s.trim()).filter(s =>
    s.length > 15 && s.split(/\s+/).length >= 4 &&
    (s.match(/\p{L}/gu) || []).length / s.length > 0.6);
}
function words(s) {
  return norm(s).split(/[\s،,;:()"«»]+/).filter(w => w.length > 2 && !STOP.has(w));
}
function freqOf(sents) {
  const f = {};
  sents.forEach(s => words(s).forEach(w => f[w] = (f[w] || 0) + 1));
  return f;
}
function keyword(s, f) {
  const ws = words(s);
  if (!ws.length) return null;
  return [...ws].sort((a, b) => f[b] - f[a])[0];
}
function shuffle(a) {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function short(s, n) { return s.length > n ? s.slice(0, n) + '…' : s; }

/* الملخص */
function summarize(text, n = 5) {
  const sents = sentences(text);
  if (sents.length <= n) return sents;
  const f = freqOf(sents);
  return sents
    .map((s, i) => {
      const ws = words(s);
      const avg = ws.length ? ws.reduce((a, w) => a + f[w], 0) / ws.length : 0;
      return { i, s, score: avg * (i < sents.length * 0.2 ? 1.2 : 1) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .sort((a, b) => a.i - b.i)
    .map(x => x.s);
}

/* بناء الأسئلة الثلاثة: اختيار من متعدد، استفهام، تكميل */
function buildSets(sents) {
  const f = freqOf(sents);
  const orig = {};
  sents.forEach(s => s.split(/\s+/).forEach(t => {
    const c = clean(t);
    if (c.length > 2 && !orig[norm(c)]) orig[norm(c)] = c;
  }));
  const keys = Object.keys(f).sort((a, b) => f[b] - f[a]);
  const mcq = [], wh = [], fill = [];

  for (const s of sents) {
    const def = s.match(DEF);
    if (def) {
      wh.push({ q: `ما المقصود بـ ${def[1].trim()}؟`, a: def[3].trim(), src: s, kw: def[1].trim() });
    }
    const kw = keyword(s, f);
    if (!kw || !orig[kw]) continue;
    const word = orig[kw];

    wh.push({ q: `ما الذي يذكره النص عن «${word}»؟`, a: s, src: s, kw: word });

    const parts = s.split(/\s+/);
    const idx = parts.findIndex(p => norm(clean(p)) === kw);
    if (idx < 0) continue;
    const blanked = [...parts];
    blanked[idx] = '_____';
    const q = blanked.join(' ');

    fill.push({ q, a: word, src: s, kw: word });

    const pool = keys.filter(k => k !== kw && orig[k] && orig[k] !== word).map(k => orig[k]);
    const opts = shuffle([word, ...shuffle(pool).slice(0, 3)]);
    mcq.push({ q, a: word, options: opts, correct: opts.indexOf(word), src: s, kw: word });
  }
  return { mcq: mcq.slice(0, 8), wh: wh.slice(0, 8), fill: fill.slice(0, 8) };
}

/* اكتشاف اللغة من النص */
function detectLang(text) {
  const letters = (text.match(/\p{L}/gu) || []).length;
  if (!letters) return 'eng';
  const arabic = (text.match(/[\u0600-\u06FF]/g) || []).length;
  if (arabic / letters > 0.3) return /[ٹڈڑںےھۓ]/.test(text) ? 'urd' : 'ara';
  const words = (text.toLowerCase().match(/\p{L}+/gu) || []);
  let best = 'eng', score = -1;
  for (const [code, list] of Object.entries(LATIN_STOP)) {
    const s = words.filter(w => list.includes(w)).length;
    if (s > score) { score = s; best = code; }
  }
  return best;
}

/* الرسوم التوضيحية */
function relatedWords(text, center) {
  const c = norm(center || '');
  return [...new Set(text.split(/\s+/).map(clean).filter(w => w.length > 2 && norm(w) !== c))].slice(0, 6);
}
function flowSvg(items) {
  const W = 320, H = 52, G = 30;
  const total = items.length * H + (items.length - 1) * G + 20;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${total}" font-family="sans-serif">`;
  items.forEach((t, i) => {
    const y = 10 + i * (H + G);
    s += `<rect x="20" y="${y}" width="${W - 40}" height="${H}" rx="12" fill="#E8F0FE" stroke="#1A73E8" stroke-width="2"/>`;
    s += `<text x="${W / 2}" y="${y + H / 2 + 6}" font-size="15" text-anchor="middle" fill="#202124">${esc(short(t, 26))}</text>`;
    if (i < items.length - 1) {
      const top = y + H, bot = top + G;
      s += `<line x1="${W / 2}" y1="${top}" x2="${W / 2}" y2="${bot - 6}" stroke="#5F6368" stroke-width="2"/>`;
      s += `<polygon points="${W / 2},${bot} ${W / 2 - 6},${bot - 8} ${W / 2 + 6},${bot - 8}" fill="#5F6368"/>`;
    }
  });
  return s + '</svg>';
}
function mindSvg(center, rel) {
  const S = 340, c = S / 2, R = 115;
  const n = Math.max(rel.length, 1);
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" font-family="sans-serif">`;
  rel.forEach((w, i) => {
    const a = 2 * Math.PI * i / n - Math.PI / 2;
    const x = c + R * Math.cos(a), y = c + R * Math.sin(a);
    s += `<line x1="${c}" y1="${c}" x2="${x}" y2="${y}" stroke="#9AA0A6" stroke-width="2"/>`;
    s += `<circle cx="${x}" cy="${y}" r="34" fill="#FEF7E0" stroke="#F9AB00" stroke-width="2"/>`;
    s += `<text x="${x}" y="${y + 5}" font-size="12" text-anchor="middle" fill="#202124">${esc(short(w, 12))}</text>`;
  });
  s += `<circle cx="${c}" cy="${c}" r="48" fill="#1A73E8"/>`;
  s += `<text x="${c}" y="${c + 6}" font-size="15" text-anchor="middle" fill="#fff">${esc(short(center, 14))}</text>`;
  return s + '</svg>';
}
function illustrate(text, center) {
  const items = text.split(/[،,؛;]/).map(s => s.trim()).filter(s => s.length > 1 && s.length < 60);
  if (items.length >= 3) return flowSvg(items.slice(0, 6));
  return mindSvg(center || short(text, 20), relatedWords(text, center));
}

/* واجهة الأسئلة */
const $ = id => document.getElementById(id);
const state = { sets: null, active: 'mcq' };

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function status(t, isErr = false) {
  $('status').textContent = t;
  $('status').className = isErr ? 'err' : '';
}
function illButton(it) {
  const wrap = el('div');
  const b = el('button', 'mini', 'رسم توضيحي');
  let shown = null;
  b.onclick = () => {
    if (shown) { shown.remove(); shown = null; return; }
    shown = el('div', 'ill');
    shown.innerHTML = illustrate(it.src || it.a, it.kw || '');
    wrap.appendChild(shown);
  };
  wrap.appendChild(b);
  return wrap;
}
function mcqCard(it) {
  const box = el('div', 'qbox');
  box.appendChild(el('div', '', it.q));
  it.options.forEach((o, i) => {
    const b = el('button', 'opt', o);
    b.onclick = () => {
      if (box.dataset.done) return;
      box.dataset.done = '1';
      box.querySelectorAll('.opt').forEach((x, j) => { if (j === it.correct) x.classList.add('ok'); });
      if (i !== it.correct) b.classList.add('no');
      box.appendChild(el('div', 'tag', i === it.correct ? 'إجابة صحيحة ✓' : 'الإجابة الصحيحة: ' + it.a));
      box.appendChild(illButton(it));
    };
    box.appendChild(b);
  });
  return box;
}
function simpleCard(it) {
  const box = el('div', 'qbox');
  box.appendChild(el('div', '', it.q));
  const d = el('details');
  d.appendChild(el('summary', '', 'إظهار الجواب'));
  d.appendChild(el('div', 'ans', it.a));
  box.appendChild(d);
  box.appendChild(illButton(it));
  return box;
}
function showSet() {
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.k === state.active));
  const list = $('list');
  list.textContent = '';
  const items = state.sets[state.active];
  if (!items.length) {
    list.textContent = 'لا توجد أسئلة من هذا النوع في هذا النص.';
    return;
  }
  items.forEach(it => list.appendChild(state.active === 'mcq' ? mcqCard(it) : simpleCard(it)));
}
function renderResults(text) {
  const res = $('results');
  res.textContent = '';
  res.appendChild(el('h2', '', 'الملخص'));
  const c1 = el('div', 'card');
  const ul = el('ul');
  summarize(text).forEach(s => ul.appendChild(el('li', '', s)));
  c1.appendChild(ul);
  res.appendChild(c1);

  state.sets = buildSets(sentences(text));
  res.appendChild(el('h2', '', 'الأسئلة'));
  const tabs = el('div', 'tabs');
  [['mcq', 'اختيار من متعدد'], ['wh', 'استفهام'], ['fill', 'تكميل']].forEach(([k, label]) => {
    const b = el('button', 'tab', `${label} (${state.sets[k].length})`);
    b.dataset.k = k;
    b.onclick = () => { state.active = k; showSet(); };
    tabs.appendChild(b);
  });
  res.appendChild(tabs);
  const list = el('div', 'card');
  list.id = 'list';
  res.appendChild(list);
  state.active = state.sets.mcq.length ? 'mcq' : state.sets.wh.length ? 'wh' : 'fill';
  showSet();
}

/* الصورة: تصغير وتحويل للأبيض والأسود، والتكبير بالضغط */
async function prepareImage(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.filter = 'grayscale(1) contrast(1.3)';
  ctx.drawImage(img, 0, 0, w, h);
  URL.revokeObjectURL(url);
  return new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.9));
}

async function runOCR(blob, pack, label) {
  status(`${label}...`);
  const worker = await Tesseract.createWorker(pack, 1, {
    logger: m => {
      if (m.status === 'recognizing text') status(`${label} ${Math.round(m.progress * 100)}%`);
    }
  });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
    const work = worker.recognize(blob).then(r => r.data.text);
    const limit = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), OCR_TIMEOUT_MS));
    return await Promise.race([work, limit]);
  } finally {
    await worker.terminate();
  }
}

async function handle(file) {
  if (!file) return;
  $('preview').src = URL.createObjectURL(file);
  $('preview').style.display = 'block';
  $('results').textContent = '';
  try {
    status('جارٍ تجهيز الصورة...');
    const blob = await prepareImage(file);
    const choice = $('lang').value;
    const pack = choice === 'auto' ? 'ara+eng' : LANG_PACKS[choice];
    let text = await runOCR(blob, pack, 'جارٍ قراءة النص');

    if (choice === 'auto') {
      const d = detectLang(text);
      if (NEEDS_RERUN.includes(d) && LANG_PACKS[d] !== pack) {
        status(`تم اكتشاف اللغة: ${LANG_NAMES[d]}. جارٍ إعادة القراءة بدقة أعلى...`);
        text = await runOCR(blob, LANG_PACKS[d], 'جارٍ إعادة القراءة');
      }
    }

    if (!text || text.trim().length < 20) {
      status('لم أستطع قراءة نص واضح. جرّب صورة أوضح ومستوية.', true);
      return;
    }
    status('تم. النتيجة بالأسفل.');
    renderResults(text);
  } catch (e) {
    if (e && e.message === 'timeout') {
      status('استغرقت القراءة وقتاً أطول من المتوقع. جرّب صورة أصغر، أو صوّر نصف الصفحة.', true);
    } else {
      status('حدث خطأ أثناء القراءة. تأكد من الاتصال في أول مرة، ثم أعد المحاولة.', true);
    }
  }
}

$('camera').addEventListener('change', e => handle(e.target.files[0]));
$('gallery').addEventListener('change', e => handle(e.target.files[0]));
$('preview').addEventListener('click', () => {
  if (!$('preview').src) return;
  $('bigimg').src = $('preview').src;
  $('viewer').style.display = 'block';
});
$('closeViewer').addEventListener('click', () => { $('viewer').style.display = 'none'; });
