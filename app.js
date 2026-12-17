const STOP = new Set([
  'في','من','على','إلى','عن','أن','إن','التي','الذي','هذا','هذه','مع','كان','كانت',
  'أو','ثم','قد','لا','ما','هو','هي','كل','بين','عند','لكن','حيث','كما',
  'the','and','of','is','to','in','that','with','a','an','are','for','on','as','by','it','this'
].map(w => norm(w)));

const MAX_SIDE = 1200;          // أقصى طول للصورة قبل القراءة
const OCR_TIMEOUT_MS = 120000;  // حد زمني للقراءة

function norm(s) {
  return s.replace(/[\u064B-\u065F\u0670]/g, '')
          .replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
          .toLowerCase();
}
function clean(w) { return w.replace(/[^\u0621-\u064A\u0030-\u0039A-Za-z]/g, ''); }
function sentences(t) {
  return t.split(/[.!?؟\n]+/).map(s => s.trim()).filter(s => s.length > 12);
}
function words(s) {
  return norm(s).split(/[\s،,;:()"«»]+/).filter(w => w.length > 2 && !STOP.has(w));
}
function freqOf(sents) {
  const f = {};
  sents.forEach(s => words(s).forEach(w => f[w] = (f[w] || 0) + 1));
  return f;
}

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

const DEF = /^(.{2,40}?)\s+(هو|هي|يعني|تعني|is|are|means)\s+(.{5,})$/i;

function makeQA(sents) {
  const f = freqOf(sents);
  const out = [];
  for (const s of sents) {
    const m = s.match(DEF);
    if (m) {
      out.push({ q: `ما المقصود بـ ${m[1].trim()}؟`, a: m[3].trim() });
      continue;
    }
    const ws = words(s);
    if (!ws.length) continue;
    const kw = [...ws].sort((a, b) => f[b] - f[a])[0];
    const parts = s.split(/\s+/);
    const idx = parts.findIndex(p => norm(clean(p)) === kw);
    if (idx < 0) continue;
    const ans = clean(parts[idx]);
    parts[idx] = '_____';
    out.push({ q: 'أكمل الفراغ: ' + parts.join(' '), a: ans });
  }
  return out.slice(0, 8);
}

const $ = id => document.getElementById(id);
function status(t, isErr = false) {
  $('status').textContent = t;
  $('status').className = isErr ? 'err' : '';
}

/* تصغير الصورة وتحويلها إلى الأبيض والأسود قبل القراءة لتسريعها */
async function prepareImage(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  await new Promise((res, rej) => {
    img.onload = res;
    img.onerror = rej;
    img.src = url;
  });
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale);
  const h = Math.round(img.naturalHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.filter = 'grayscale(1) contrast(1.3)';
  ctx.drawImage(img, 0, 0, w, h);
  URL.revokeObjectURL(url);
  return new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.9));
}

async function runOCR(blob) {
  const lang = $('lang').value;
  status('جارٍ تحضير محرك القراءة...');
  const worker = await Tesseract.createWorker(lang, 1, {
    logger: m => {
      if (m.status === 'recognizing text') {
        status(`جارٍ قراءة النص ${Math.round(m.progress * 100)}%`);
      }
    }
  });
  try {
    await worker.setParameters({
      tessedit_pageseg_mode: '6',
      preserve_interword_spaces: '1'
    });
    const work = worker.recognize(blob).then(r => r.data.text);
    const limit = new Promise((_, rej) =>
      setTimeout(() => rej(new Error('timeout')), OCR_TIMEOUT_MS));
    return await Promise.race([work, limit]);
  } finally {
    await worker.terminate();
  }
}

function render(text) {
  const res = $('results');
  res.textContent = '';

  const summary = summarize(text);
  const qa = makeQA(sentences(text));

  const h1 = document.createElement('h2');
  h1.textContent = 'الملخص';
  res.appendChild(h1);
  const card1 = document.createElement('div');
  card1.className = 'card';
  const ul = document.createElement('ul');
  summary.forEach(s => {
    const li = document.createElement('li');
    li.textContent = s;
    ul.appendChild(li);
  });
  card1.appendChild(ul);
  res.appendChild(card1);

  const h2 = document.createElement('h2');
  h2.textContent = 'أسئلة وأجوبة';
  res.appendChild(h2);
  const card2 = document.createElement('div');
  card2.className = 'card';
  if (!qa.length) card2.textContent = 'لم أجد أسئلة مناسبة في هذا النص.';
  qa.forEach(item => {
    const d = document.createElement('details');
    const s = document.createElement('summary');
    s.textContent = item.q;
    const a = document.createElement('div');
    a.className = 'ans';
    a.textContent = 'الجواب: ' + item.a;
    d.appendChild(s);
    d.appendChild(a);
    card2.appendChild(d);
  });
  res.appendChild(card2);
}

async function handle(file) {
  if (!file) return;
  $('preview').src = URL.createObjectURL(file);
  $('preview').style.display = 'block';
  $('results').textContent = '';
  try {
    status('جارٍ تجهيز الصورة...');
    const blob = await prepareImage(file);
    const text = await runOCR(blob);
    if (!text || text.trim().length < 20) {
      status('لم أستطع قراءة نص واضح. جرّب صورة أوضح ومستوية.', true);
      return;
    }
    status('تم. النتيجة بالأسفل.');
    render(text);
  } catch (e) {
    if (e && e.message === 'timeout') {
      status('استغرقت القراءة وقتاً أطول من المتوقع. جرّب صورة أصغر أو أوضح، أو صوّر نصف الصفحة.', true);
    } else {
      status('حدث خطأ أثناء القراءة. تأكد من الاتصال في أول مرة، ثم أعد المحاولة.', true);
    }
  }
}

$('camera').addEventListener('change', e => handle(e.target.files[0]));
$('gallery').addEventListener('change', e => handle(e.target.files[0]));
