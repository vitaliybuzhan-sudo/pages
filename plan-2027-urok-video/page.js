// Урок «Зачем вообще что-то планировать?». Собрано из Claude Design конвертером dc2gh: разметка в sections/, логика ниже.
// Работает внутри shadow root загрузчика (loader.js).
// dc-lite: tiny renderer for pages converted from Claude Design (.dc.html).
// Templates are precompiled to JSON trees at build time; this file renders them to HTML strings
// (same code is used at build time for the first paint and in the browser for updates).
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const BOOL = new Set(['open', 'hidden', 'disabled', 'checked', 'selected', 'required']);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escA = (s) => esc(s).replace(/"/g, '&quot;');

function lookup(expr, scope) {
  expr = expr.trim();
  if (expr === 'true') return true;
  if (expr === 'false') return false;
  let v = scope;
  for (const k of expr.split('.')) { if (v == null) return undefined; v = v[k]; }
  return v;
}
// "text {{ a.b }} more" → string; a lone binding keeps its raw value
function interp(str, scope) {
  const m = /^\{\{\s*([^}]+?)\s*\}\}$/.exec(str);
  if (m) return lookup(m[1], scope);
  return str.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, e) => { const v = lookup(e, scope); return v == null ? '' : v; });
}
const truthy = (v) => !!v && v !== 'false';

// handlers: array collecting functions; elements get data-h="<index>"
function render(nodes, scope, handlers) {
  let out = '';
  for (const n of nodes) {
    if (n.t === 'x') out += n.v;                      // raw static html
    else if (n.t === 's') out += esc(interp(n.v, scope) ?? '');
    else if (n.t === 'if') { if (truthy(lookup(n.e, scope))) out += render(n.k, scope, handlers); }
    else if (n.t === 'for') {
      const list = lookup(n.e, scope) || [];
      for (const item of list) out += render(n.k, Object.assign(Object.create(scope), { [n.as]: item }), handlers);
    } else if (n.t === 'el') {
      out += '<' + n.tag;
      for (const [k, v] of n.a) {
        if (/^on[a-z]+$/i.test(k)) {
          const fn = interp(v, scope);
          if (typeof fn === 'function') { handlers.push(fn); out += ' data-h="' + (handlers.length - 1) + '"'; }
          continue;
        }
        const val = v == null ? null : interp(v, scope);
        if (BOOL.has(k) && v != null && /\{\{/.test(v)) { if (truthy(val)) out += ' ' + k; continue; }
        out += val == null ? ' ' + k : ' ' + k + '="' + escA(val) + '"';
      }
      out += '>';
      if (!VOID.has(n.tag)) out += render(n.k, scope, handlers) + '</' + n.tag + '>';
    }
  }
  return out;
}

// Browser side: mount regions/bindings and drive a Component (DCLogic-like) instance.
function mount(root, wrap, Comp, spec) {
  const regions = Array.from(root.querySelectorAll('dc-r')).map((el) => ({ el, tpl: spec.regions[el.dataset.r], html: null, h: [] }));
  const binds = Array.from(root.querySelectorAll('[data-bind]')).map((el) => ({ el, b: spec.binds[el.dataset.bind], last: {} }));
  // Bound elements start with their build-time values, so a value only gets written when it really changes.
  binds.forEach((x) => { for (const [k] of x.b.a) x.last[k] = undefined; });
  let comp, vals, pending = false;
  const doRender = () => {
    pending = false;
    vals = comp.renderVals();
    for (const r of regions) {
      const h = [];
      const html = render(r.tpl, vals, h);
      r.h = h;
      if (html === r.html) continue;
      // keep keyboard focus on the same control after a re-render
      const ae = root.activeElement, fi = ae && r.el.contains(ae) ? ae.getAttribute('data-h') : null;
      r.el.innerHTML = html;
      r.html = html;
      if (fi != null) { const f = r.el.querySelector('[data-h="' + fi + '"]'); if (f) f.focus({ preventScroll: true }); }
    }
    for (const x of binds) {
      for (const [k, v] of x.b.a) {
        let val = interp(v, vals);
        if (/^on[a-z]+$/i.test(k)) continue;
        if (BOOL.has(k)) { val = truthy(val); if (x.last[k] === val) continue; x.last[k] = val; if (x.last.__init) x.el.toggleAttribute(k, val); continue; }
        val = val == null ? '' : String(val);
        if (x.last[k] === val) continue;
        x.last[k] = val;
        if (x.el.getAttribute(k) !== val) x.el.setAttribute(k, val);
      }
      if (x.b.text != null) {
        const t = String(interp(x.b.text, vals) ?? '');
        if (x.last.__text !== t) { x.last.__text = t; if (x.el.textContent !== t) x.el.textContent = t; }
      }
      x.last.__init = true;
    }
  };
  const schedule = () => { if (!pending) { pending = true; requestAnimationFrame(doRender); } };
  root.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('[data-h],[data-bind]');
    if (!t) return;
    if (t.hasAttribute('data-h')) {
      const r = regions.find((r) => r.el.contains(t));
      const fn = r && r.h[+t.getAttribute('data-h')];
      if (fn) fn(e);
      return;
    }
    const b = spec.binds[t.dataset.bind];
    const on = b && b.a.find(([k]) => /^onclick$/i.test(k));
    if (on) { const fn = interp(on[1], vals); if (typeof fn === 'function') fn(e); }
  });
  comp = new Comp(spec.props);
  comp.__schedule = schedule;
  doRender();
  wrap.classList.add('dc-ready');
  if (comp.componentDidMount) comp.componentDidMount();
  return comp;
}

class DCLogic {
  constructor(props) { this.props = props || {}; }
  setState(patch) {
    if (typeof patch === 'function') patch = patch(this.state);
    this.state = Object.assign({}, this.state, patch);
    if (this.__schedule) this.__schedule();
  }
}

const SPEC = {"props":{"stage":"auto","closed":false},"regions":[[],[],[{"t":"for","e":"curBtns","as":"c","k":[{"t":"el","tag":"button","a":[["type","button"],["onClick","{{ c.pick }}"],["aria-pressed","{{ c.on }}"],["style","{{ c.style }}"]],"k":[{"t":"s","v":"{{ c.label }}"}]}]}],[{"t":"if","e":"hasNext","k":[{"t":"el","tag":"p","a":[["style","padding:12px 14px;background:#F4F4F2;border-radius:14px;font-size:15px;line-height:1.45"]],"k":[{"t":"s","v":"{{ nextNote }}"}]}]}]],"binds":[{"a":[],"text":"{{ course }}"},{"a":[],"text":"{{ ws }}"}]};
const FONTS = ["https://fonts.googleapis.com/css2?family=Unbounded:wght@500;700;800&family=Golos+Text:wght@400;500;600&display=swap"];
let __doc;
// Цены и этапы — как на лендинге (московское время)
const PRICES = {
  rub: { course: [2990, 6290, 12990], ws: [11290, 14490, 20990], sym: '₽' },
  kzt: { course: [16490, 33990, 69990], ws: [60990, 78990, 113990], sym: '₸' }
};
const plural = (n, f) => { const a = n % 10, b = n % 100; return f[a === 1 && b !== 11 ? 0 : a >= 2 && a <= 4 && (b < 10 || b >= 20) ? 1 : 2]; };
// Остаток без секунд: «1 день 6 часов», «6 часов 12 минут», «12 минут»
const leftText = ms => {
  const m = Math.max(0, Math.floor(ms / 60000)), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mi = m % 60;
  const D = d + ' ' + plural(d, ['день', 'дня', 'дней']), H = h + ' ' + plural(h, ['час', 'часа', 'часов']), M = mi + ' ' + plural(mi, ['минута', 'минуты', 'минут']);
  return d > 0 ? D + (h > 0 ? ' ' + H : '') : h > 0 ? H + (mi > 0 ? ' ' + M : '') : M;
};
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
class Component extends DCLogic {
  state = { cur: Component.detectCur(), now: Date.now() };
  componentDidMount() { this.t = setInterval(() => this.setState({ now: Date.now() }), 10000); }
  componentWillUnmount() { clearInterval(this.t); }
  static detectCur() {
    let tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    return ['Asia/Almaty', 'Asia/Qostanay', 'Asia/Aqtobe', 'Asia/Aqtau', 'Asia/Atyrau', 'Asia/Oral', 'Asia/Qyzylorda'].indexOf(tz) >= 0 ? 'kzt' : 'rub';
  }
  renderVals() {
    const now = this.state.now;
    const ends = [new Date('2026-12-18T00:00:00+03:00').getTime(), new Date('2027-01-01T00:00:00+03:00').getTime()];
    const st = this.props.stage ?? 'auto';
    const stage = st !== 'auto' ? Number(st) : now < ends[0] ? 0 : now < ends[1] ? 1 : 2;
    const cur = this.state.cur, P = PRICES[cur];
    const money = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' ' + P.sym;
    const curBtns = [['rub', '₽ Рубли'], ['kzt', '₸ Тенге']].map(([id, label]) => ({
      label, on: id === cur ? 'true' : 'false',
      style: 'padding:7px 14px;border:0;border-radius:999px;font:inherit;font-size:14px;font-weight:600;cursor:pointer;transition:background .2s,color .2s;' + (id === cur ? 'background:#0E0E0E;color:#fff' : 'background:transparent;color:#4A4A4A'),
      pick: () => this.setState({ cur: id })
    }));
    const nextNote = stage === 0
      ? 'Это ранняя цена до 17 декабря. С 18 декабря курс будет стоить ' + money(P.course[1]) + ', с 1 января — ' + money(P.course[2]) + '.'
      : stage === 1 ? 'Это цена до 31 декабря. С 1 января курс будет стоить ' + money(P.course[2]) + '.' : '';
    return { curBtns, course: money(P.course[stage]), ws: money(P.ws[stage]), hasNext: stage < 2, nextNote };
  }
}

const WATCH_MS = 48 * 3600000;
const OFFER_DELAY_MS = 90000;
const WATCH_KEY = 'ap-lesson1-first-open';
function deadlineFor(storage, now) {
  try {
    if (storage.getItem(WATCH_KEY) === null) storage.setItem(WATCH_KEY, String(now));
    const first = Number(storage.getItem(WATCH_KEY));
    return Number.isSafeInteger(first) && first > 0 && first <= now ? first + WATCH_MS : null;
  } catch { return null; }
}
function leftSeconds(until, now) { return Math.max(0, Math.ceil((until-now)/1000)); }
function revealOfferAfter(offer, firstOpen, now = () => Date.now()) {
  if (!offer) return;
  const deadline = firstOpen + OFFER_DELAY_MS;
  let job;
  const check = () => {
    clearTimeout(job);
    const delay = deadline - now();
    if (delay > 0) {
      job = setTimeout(check, delay);
      return;
    }
    offer.style.removeProperty('visibility');
    offer.removeAttribute('inert');
    offer.removeAttribute('aria-hidden');
    window.removeEventListener('pageshow', check);
    document.removeEventListener('visibilitychange', check);
  };
  window.addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', check);
  check();
}
function initWatch(root) {
  const q = k => root.querySelector('[data-watch-'+k+']');
  const panel=q('panel'), box=q('frame'), left=q('left'), expires=q('expires'), closed=q('closed'), error=q('error'), loading=q('loading');
  if (![panel,box,left,expires,closed,error,loading].every(Boolean)) return;
  loading.hidden = true;
  const first = Date.now();
  let expiry;
  try { expiry = deadlineFor(window.localStorage, first); } catch { expiry = null; }
  revealOfferAfter(root.querySelector('[data-watch-offer]'), expiry === null ? first : expiry - WATCH_MS);
  if (expiry === null) { error.hidden=false; return; }
  expires.dateTime = new Date(expiry).toISOString();
  expires.textContent = new Intl.DateTimeFormat('ru-RU',{dateStyle:'long',timeStyle:'short'}).format(expiry);
  let last=first, timer;
  const tick=()=>{
    last = Math.max(last, Date.now());
    const s = leftSeconds(expiry,last);
    if (!s) {
      box.replaceChildren(); panel.hidden=true; closed.hidden=false;
      clearInterval(timer);
      return false;
    }
    const d=Math.floor(s/86400);
    left.textContent = (d ? d+' '+plural(d,['день','дня','дней'])+' ' : '')+[Math.floor(s%86400/3600),Math.floor(s%3600/60),s%60].map(n=>String(n).padStart(2,'0')).join(':');
    return true;
  };
  if (!tick()) return;
  const frame=document.createElement('iframe');
  frame.title='Зачем вообще что-то планировать?';
  frame.allow='accelerometer; fullscreen; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
  frame.allowFullscreen=true;
  frame.style.cssText='display:block;width:100%;height:100%;border:0';
  frame.src='https://v.lpxl.ru/v/f58gjCgerEugHLZx8Lj35w?showTitle=false&showControls=true&muted=false&autoplay=false';
  box.replaceChildren(frame); panel.hidden=false;
  timer=setInterval(tick,250);
  window.addEventListener('pageshow',tick);
  document.addEventListener('visibilitychange',tick);
}

export default function init(root, host) {
  initWatch(root);
  const wrap = root.querySelector('.dc-page');
  // Шрифты: @font-face внутри shadow root не работает, поэтому ссылка идет в <head> страницы
  const fontsCss = FONTS.map((href) => new Promise((res) => {
    let l = document.querySelector('link[href="' + href + '"]');
    if (!l) { l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l); }
    else if (l.sheet) return res();
    l.addEventListener('load', res); l.addEventListener('error', res); setTimeout(res, 4000);
  }));
  // fonts.ready для логики страницы: сначала дождаться CSS шрифтов, потом загрузки самих шрифтов
  const ready = Promise.all(fontsCss).then(() => new Promise((r) => requestAnimationFrame(r))).then(() => document.fonts && document.fonts.ready);
  __doc = { documentElement: wrap, querySelector: (s) => root.querySelector(s), querySelectorAll: (s) => root.querySelectorAll(s), fonts: document.fonts ? { ready } : null };
  // Якоря (#tariffs и т.п.): браузер не видит id внутри shadow root
  root.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href^="#"]');
    if (!a || a.hasAttribute('data-h') || a.hasAttribute('data-bind')) return;
    const id = a.getAttribute('href').slice(1);
    const el = id && root.getElementById(id);
    if (!el) return;
    e.preventDefault();
    el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
  return mount(root, wrap, Component, SPEC);
}
