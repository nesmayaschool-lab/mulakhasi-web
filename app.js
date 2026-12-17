const STOP = new Set([
  'في','من','على','إلى','عن','أن','إن','التي','الذي','هذا','هذه','مع','كان','كانت',
  'أو','ثم','قد','لا','ما','هو','هي','كل','بين','عند','لكن','حيث','كما',
  'the','and','of','is','to','in','that','with','a','an','are','for','on','as','by','it','this'
].map(w => norm(w)));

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

async function runOCR(file) {
  const lang = $('lang').value;
  status('جارٍ تجهيز محرك القراءة...');
  const worker = await Tesseract.createWorker(lang, 1, {
    logger: m => {
      if (m.status === 'recognizing text') status(`جارٍ قراءة النص ${Math.round(m.progress * 100)}%`);
      else status('جارٍ التحضير...');
    }
  });
  const { data: { text } } = await worker.recognize(file);
  await worker.terminate();
  return text;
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
  if (!qa.length) {
    card2.textContent = 'لم أجد أسئلة مناسبة في هذا النص.';
  }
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
  const url = URL.createObjectURL(file);
  $('preview').src = url;
  $('preview').style.display = 'block';
  $('results').textContent = '';
  try {
    const text = await runOCR(file);
    if (!text || text.trim().length < 20) {
      status('لم أستطع قراءة نص واضح. جرّب صورة أوضح ومستوية.', true);
      return;
    }
    status('تم. النتيجة بالأسفل.');
    render(text);
  } catch (e) {
    status('حدث خطأ أثناء القراءة. تأكد من الاتصال في أول مرة، ثم أعد المحاولة.', true);
  }
}

$('camera').addEventListener('change', e => handle(e.target.files[0]));
$('gallery').addEventListener('change', e => handle(e.target.files[0]));
