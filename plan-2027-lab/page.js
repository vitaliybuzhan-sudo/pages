// Лаборатория — предложение для участников потока. Собрано из Claude Design конвертером dc2gh: разметка в sections/, логика ниже.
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

const SPEC = {"props":{"tariff":"course","stage":"auto","expired":false,"videoLength":"4 мин"},"regions":[[{"t":"if","e":"showWorkshop","k":[{"t":"el","tag":"li","a":[["style","display:flex;gap:12px;align-items:flex-start"]],"k":[{"t":"el","tag":"span","a":[["aria-hidden","true"],["style","flex:none;width:22px;height:22px;margin-top:1px;border-radius:50%;background:#FFE7D6;color:#C25E14;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700"]],"k":[{"t":"x","v":"✓"}]},{"t":"el","tag":"span","a":[["style","display:flex;flex-direction:column;gap:2px"]],"k":[{"t":"el","tag":"span","a":[["style","font-weight:500"]],"k":[{"t":"x","v":"Воркшоп «Глобальный план»"}]},{"t":"el","tag":"span","a":[["style","font-size:14px;color:#4A4A4A"]],"k":[{"t":"x","v":"10 января, 6 часов живой работы"}]}]}]}]}],[{"t":"if","e":"active","k":[{"t":"x","v":"\n        "},{"t":"el","tag":"div","a":[["style","display:flex;flex-direction:column;gap:22px"]],"k":[{"t":"x","v":"\n          "},{"t":"el","tag":"div","a":[["style","display:flex;flex-direction:column;gap:8px"]],"k":[{"t":"x","v":"\n            "},{"t":"el","tag":"div","a":[["role","group"],["aria-label","Валюта"],["style","align-self:flex-start;display:flex;gap:4px;padding:4px;margin-bottom:6px;border:1px solid #d6d6d6;border-radius:999px"]],"k":[{"t":"for","e":"curBtns","as":"c","k":[{"t":"el","tag":"button","a":[["type","button"],["onClick","{{ c.pick }}"],["aria-pressed","{{ c.on }}"],["style","{{ c.style }}"]],"k":[{"t":"s","v":"{{ c.label }}"}]}]}]},{"t":"x","v":"\n            "},{"t":"el","tag":"span","a":[["style","font-size:15px;color:#4A4A4A"]],"k":[{"t":"x","v":"Доплата за год"}]},{"t":"x","v":"\n            "},{"t":"el","tag":"div","a":[["style","display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 14px"]],"k":[{"t":"if","e":"discounted","k":[{"t":"el","tag":"del","a":[["style","font-family:Golos Text,sans-serif;font-size:clamp(17px,3.2vw,24px);line-height:1.1;color:#686862;white-space:nowrap;text-decoration-thickness:1.5px"],["aria-label","После повышения доплата {{ nextTopUp }}"]],"k":[{"t":"s","v":"{{ nextTopUp }}"}]}]},{"t":"el","tag":"span","a":[["style","font-family:Unbounded,sans-serif;font-weight:800;font-size:clamp(38px,6vw,52px);line-height:1;font-variant-numeric:tabular-nums;white-space:nowrap"]],"k":[{"t":"s","v":"{{ topUp }}"}]}]},{"t":"x","v":"\n            "},{"t":"x","v":"\n          "}]},{"t":"x","v":"\n\n          "},{"t":"x","v":"\n\n          "},{"t":"el","tag":"div","a":[["style","display:flex;flex-direction:column;gap:10px"]],"k":[{"t":"x","v":"\n            "},{"t":"if","e":"directHref","k":[{"t":"el","tag":"a","a":[["href","{{ directHref }}"],["style","padding:19px;background:#0E0E0E;color:#fff;border-radius:16px;text-align:center;font-size:18px;font-weight:600;text-decoration:none"],["class","dc-hv2"]],"k":[{"t":"s","v":"{{ directLabel }}"}]}]},{"t":"el","tag":"a","a":[["href","{{ managerHref }}"],["style","{{ managerStyle }}"],["class","dc-hv2"],["target","_blank"],["rel","noopener noreferrer"]],"k":[{"t":"x","v":"Оформить через менеджера"}]},{"t":"x","v":"\n            "},{"t":"el","tag":"a","a":[["href","{{ quarterlyHref }}"],["style","padding:15px;border:1.5px solid #d6d6d6;color:#0E0E0E;border-radius:16px;text-align:center;font-size:16px;font-weight:500;text-decoration:none"],["class","dc-hv3"]],"k":[{"t":"x","v":"Нет, спасибо, остаюсь с курсом"}]},{"t":"x","v":"\n          "}]},{"t":"x","v":"\n          "},{"t":"el","tag":"p","a":[["style","text-align:center;font-size:14px;color:#4A4A4A"]],"k":[{"t":"x","v":"Разовый платеж, без автосписаний · 14 дней на возврат"}]},{"t":"x","v":"\n        "}]},{"t":"x","v":"\n      "}]}],[]],"binds":[{"a":[],"text":"Виталий о Лаборатории · {{ videoLength }}"}]};
const FONTS = ["https://fonts.googleapis.com/css2?family=Unbounded:wght@500;700;800&family=Golos+Text:wght@400;500;600&display=swap"];
let __doc;
// Цены курса по этапам — как на лендинге. Итог за Лабораторию для участников потока — как $299.
// LAB_TOTAL и LAB_FULL (как $399) — пересчет на утверждении.
const PRICES = {
  rub: { course: [2990, 6290, 12990], ws: [11290, 14490, 20990], total: 24490, full: 32990, sym: '₽' },
  kzt: { course: [16490, 33990, 69990], ws: [60990, 78990, 113990], total: 132990, full: 177990, sym: '₸' }
};
const OFFER_WINDOW_MS = 48 * 60 * 60 * 1000;
const OFFER_VISIT_KEY = 'plan-2027-lab:first-visit:v1';
function firstOfferVisit(now) {
  const pageOpened = Number(window.performance?.timeOrigin);
  const first = Number.isFinite(pageOpened) && pageOpened > 0 && pageOpened <= now ? pageOpened : now;
  for (const key of ['localStorage', 'sessionStorage']) {
    try {
      const store = window[key], previous = Number(store.getItem(OFFER_VISIT_KEY));
      if (Number.isFinite(previous) && previous > 0) return previous;
      store.setItem(OFFER_VISIT_KEY, String(first));
      return first;
    } catch {}
  }
  return first;
}
const formatCountdown = ms => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
};

const TARIFF_NAMES = { course: '«Курс»', ws: '«Курс + Воркшоп»' };
function managerOfferHref(t, term, cur, expired) {
  const course = TARIFF_NAMES[t] ? 'Мой тариф: ' + TARIFF_NAMES[t] + '.' : 'Проверьте, пожалуйста, мой тариф.';
  const currency = cur === 'kzt' ? 'тенге' : 'рубли';
  const msg = 'Здравствуйте! Я уже оплатил(а) «Антихрупкое планирование». ' + course +
    ' Хочу оформить Лабораторию ' + term + '. Валюта для оплаты: ' + currency +
    '. На странице сейчас ' + (expired ? 'цена после повышения' : 'цена первых 48 часов') +
    '. Проверьте, пожалуйста, мой заказ и подтвердите сумму.';
  return 'https://t.me/vitaliybuzhancom?text=' + encodeURIComponent(msg);
}
function readOfferQuery() {
  const s = new URLSearchParams(window.location.search);
  const t = s.get('t'), cur = s.get('cur'), stage = s.get('stage'), paid = s.get('paid');
  const ms = paid ? (/^\d+$/.test(paid) ? Number(paid) : Date.parse(paid)) : NaN;
  return {
    t: t === 'course' || t === 'ws' ? t : null,
    cur: cur === 'rub' || cur === 'kzt' ? cur : null,
    stage: /^[123]$/.test(stage ?? '') ? Number(stage) - 1 : null,
    paid: Number.isFinite(ms) && ms >= Date.UTC(2026, 10, 28) && ms <= Date.now() ? ms : null
  };
}
function quarterlyOfferHref(q, cur) {
  const params = new URLSearchParams({cur});
  if (q.t) params.set('t', q.t);
  if (q.paid !== null) params.set('paid', String(q.paid));
  if (q.stage !== null) params.set('stage', String(q.stage + 1));
  return '/plan-2027-lab-3?' + params.toString();
}

const DIRECT_CHECKOUT = new Set(["rub-course-1-1","rub-course-1-2","rub-course-2-1","rub-course-2-2","rub-course-3-1","rub-course-3-2","rub-ws-1-1","rub-ws-1-2","rub-ws-2-1","rub-ws-2-2","rub-ws-3-1","rub-ws-3-2","rub-quarter-1-1","rub-quarter-1-2","kzt-course-1-1","kzt-course-1-2","kzt-course-2-1","kzt-course-2-2","kzt-course-3-1","kzt-course-3-2","kzt-ws-1-1","kzt-ws-1-2","kzt-ws-2-1","kzt-ws-2-2","kzt-ws-3-1","kzt-ws-3-2","kzt-quarter-1-1","kzt-quarter-1-2"]);
class Component extends DCLogic {
  state = { now: Date.now(), opened: firstOfferVisit(Date.now()), cur: readOfferQuery().cur ?? Component.detectCur(), q: readOfferQuery() };
  // Валюта по умолчанию: тенге для часовых поясов Казахстана, рубли для остальных
  static detectCur() {
    let tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    return ['Asia/Almaty', 'Asia/Qostanay', 'Asia/Aqtobe', 'Asia/Aqtau', 'Asia/Atyrau', 'Asia/Oral', 'Asia/Qyzylorda'].indexOf(tz) >= 0 ? 'kzt' : 'rub';
  }
  renderVals() {
    const q = this.state.q, now = this.state.now;
    const tariff = q.t === 'ws' || q.t === 'course' ? q.t : (this.props.tariff ?? 'course');
    const paid = q.paid ?? this.state.opened;
    const ends = [new Date('2026-12-18T00:00:00+03:00').getTime(), new Date('2027-01-01T00:00:00+03:00').getTime()];
    const st = this.props.stage ?? 'auto';
    const stage = q.stage ?? (st !== 'auto' ? Number(st) : paid < ends[0] ? 0 : paid < ends[1] ? 1 : 2);
    const expired = (this.props.expired ?? false) || now >= this.state.opened + OFFER_WINDOW_MS;
    const cur = this.state.cur, P = PRICES[cur];
    const key = q.t && q.stage !== null ? cur + '-' + q.t + '-' + (q.stage + 1) + '-' + (expired ? 2 : 1) : null;
    const directHref = DIRECT_CHECKOUT.has(key) ? '/plan-2027-lab-pay-' + key : '';
    const managerStyle = directHref ? "padding:15px;border:1.5px solid #d6d6d6;color:#0E0E0E;border-radius:16px;text-align:center;font-size:16px;font-weight:600;text-decoration:none;" : "padding:19px;background:#0E0E0E;color:#fff;border-radius:16px;text-align:center;font-size:18px;font-weight:600;text-decoration:none;";
    const money = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' ' + P.sym;
    const curBtns = [['rub', '₽ Рубли'], ['kzt', '₸ Тенге']].map(([id, label]) => ({
      label, on: id === cur ? 'true' : 'false',
      style: 'padding:7px 14px;border:0;border-radius:999px;font:inherit;font-size:14px;font-weight:600;cursor:pointer;transition:background .2s,color .2s;' + (id === cur ? 'background:#0E0E0E;color:#fff' : 'background:transparent;color:#4A4A4A'),
      pick: () => this.setState({ cur: id })
    }));
    return {
      curBtns,
      active: true,
      discounted: !expired,
      directHref, directLabel: cur === 'rub' ? 'Оплатить картой РФ' : 'Оплатить онлайн', managerStyle,
      managerHref: managerOfferHref(q.t, 'на год', cur, expired),
      quarterlyHref: quarterlyOfferHref(q, cur),
      showWorkshop: tariff === 'course',
      topUp: money((expired ? P.full : P.total) - P[tariff][stage]),
      nextTopUp: money(P.full - P[tariff][stage]),
      total: money(expired ? P.full : P.total),
      full: money(P.full),
      videoLength: this.props.videoLength ?? '4 мин'
    };
  }
}

function bindOfferReveal(root) {
  const player = root.querySelector('[data-lab-video]');
  const gate = root.querySelector('[data-lab-gate]');
  const fallback = root.querySelector('[data-lab-offer-fallback]');
  if (!gate || !fallback) return () => {};
  const origin = player ? new URL(player.src).origin : '';
  const videoId = player ? new URL(player.src).pathname.split('/').pop() : '';
  let revealed = false, waiting, fallbackDeadline, polling, last = null, watched = 0;
  const clearWatch = () => clearTimeout(waiting);
  const showFallback = () => { if (!revealed) fallback.hidden = false; };
  const armFallback = () => { clearWatch(); waiting = setTimeout(showFallback, 12000); };
  const reveal = () => {
    if (revealed) return;
    revealed = true;
    clearWatch();
    clearTimeout(fallbackDeadline);
    clearInterval(polling);
    gate.hidden = false;
    fallback.hidden = true;
    window.removeEventListener('message', handle);
  };
  const advance = time => {
    if (!Number.isFinite(time)) return;
    const delta = last === null ? 0 : time - last;
    if (delta < 0 && delta > -0.5) return; // A periodic response can race with an event.
    last = time;
    if (delta > 0 && delta <= 4) watched += delta;
    if (watched >= 20) reveal();
  };
  function handle(e) {
    const data = e.data;
    if (!player || e.origin !== origin || e.source !== player.contentWindow ||
        data?.source !== 'AccelPlayer' || data.videoId !== videoId) return;
    if (data.action === 'currentTime') { advance(data.value); return; }
    const time = data.value?.currentTime;
    switch (data.event) {
      case 'onReady': clearWatch(); break;
      case 'onUnavailable': clearWatch(); showFallback(); break;
      case 'onStart': armFallback(); break;
      case 'onPlay':
        if (Number.isFinite(time)) last = time;
        armFallback();
        break;
      case 'onPause':
        if (last !== null) advance(time);
        last = null;
        clearWatch();
        break;
      case 'onSeek': last = Number.isFinite(time) ? time : null; break;
      case 'onProgress':
        if (data.value?.playing === true) {
          advance(time);
          if (!revealed) armFallback();
        } else if (Number.isFinite(time) && time !== 0) {
          advance(time);
        }
        break;
      case 'onStop': clearWatch(); showFallback(); break;
    }
  }
  fallback.addEventListener('click', () => {
    reveal();
    gate.setAttribute('tabindex', '-1');
    gate.focus({ preventScroll: true });
  });
  if (player) {
    window.addEventListener('message', handle);
    armFallback();
    fallbackDeadline = setTimeout(showFallback, 25000);
    polling = setInterval(() => {
      player.contentWindow?.postMessage({ action: 'getCurrentTime' }, origin);
    }, 1000);
  } else showFallback();
  return () => {
    clearWatch();
    clearTimeout(fallbackDeadline);
    clearInterval(polling);
    window.removeEventListener('message', handle);
  };
}

export default function init(root, host) {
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
  const comp = mount(root, wrap, Component, SPEC);
  const disposeReveal = bindOfferReveal(root);
  comp.componentWillUnmount = () => { disposeReveal(); clearInterval(comp.t); };
  const timer = root.querySelector('[data-offer-countdown]');
  const hint = root.querySelector('[data-offer-countdown-hint]');
  const digits = root.querySelector('[data-offer-countdown-digits]');
  if (timer && hint && digits) {
    const heading = timer.querySelector('[data-offer-countdown-label]') ?? Array.from(timer.querySelectorAll('span,div,strong')).find(el => !el.children.length && /осталось|законч|предложен|спеццен/i.test(el.textContent));
    if (heading) heading.textContent = 'До повышения цены';
    const deadline = comp.state.opened + OFFER_WINDOW_MS;
    const tick = () => {
      const now = Date.now(), remaining = deadline - now;
      if (remaining <= 0 || comp.props.expired) {
        clearInterval(comp.t);
        timer.hidden = true;
        hint.hidden = true;
        timer.parentElement.hidden = true;
        comp.setState({ now });
        return;
      }
      digits.textContent = formatCountdown(remaining);
      timer.hidden = false;
      hint.hidden = true;
    };
    comp.t = setInterval(tick, 250);
    tick();
  } else if (hint && comp.props.expired) {
    hint.hidden = true;
    if (timer) timer.parentElement.hidden = true;
  }
  return comp;
}
