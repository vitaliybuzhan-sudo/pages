// Лаборатория на 3 месяца — предложение для участников потока. Собрано из Claude Design конвертером dc2gh: разметка в sections/, логика ниже.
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

const SPEC = {"props":{"expired":false},"regions":[[{"t":"if","e":"active","k":[{"t":"x","v":"\n        "},{"t":"el","tag":"div","a":[["style","display:flex;flex-direction:column;gap:22px"]],"k":[{"t":"x","v":"\n          "},{"t":"el","tag":"div","a":[["style","display:flex;flex-direction:column;gap:8px"]],"k":[{"t":"x","v":"\n            "},{"t":"el","tag":"div","a":[["role","group"],["aria-label","Валюта"],["style","align-self:flex-start;display:flex;gap:4px;padding:4px;margin-bottom:6px;border:1px solid #d6d6d6;border-radius:999px"]],"k":[{"t":"for","e":"curBtns","as":"c","k":[{"t":"el","tag":"button","a":[["type","button"],["onClick","{{ c.pick }}"],["aria-pressed","{{ c.on }}"],["style","{{ c.style }}"]],"k":[{"t":"s","v":"{{ c.label }}"}]}]}]},{"t":"x","v":"\n            "},{"t":"el","tag":"span","a":[["style","font-size:15px;color:#4A4A4A"]],"k":[{"t":"x","v":"За 3 месяца"}]},{"t":"x","v":"\n            "},{"t":"el","tag":"div","a":[["data-oto-clock",""],["style","font-size:16px;font-weight:650;text-align:center;color:#222;margin:5px 0;font-variant-numeric:tabular-nums;font-family:Golos Text,sans-serif"],["role","timer"],["aria-live","off"]],"k":[{"t":"s","v":""}]},{"t":"el","tag":"div","a":[["style","display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 14px"]],"k":[{"t":"if","e":"discounted","k":[{"t":"el","tag":"del","a":[["style","font-family:Golos Text,sans-serif;font-size:clamp(17px,3.2vw,24px);line-height:1.1;color:#686862;white-space:nowrap;text-decoration-thickness:1.5px"],["aria-label","После повышения {{ full }}"]],"k":[{"t":"s","v":"{{ full }}"}]}]},{"t":"el","tag":"span","a":[["style","font-family:Unbounded,sans-serif;font-weight:800;font-size:clamp(38px,6vw,52px);line-height:1;font-variant-numeric:tabular-nums;white-space:nowrap"]],"k":[{"t":"s","v":"{{ price }}"}]}]},{"t":"x","v":"\n            "},{"t":"el","tag":"p","a":[["style","font-size:16px;line-height:1.45;color:#4A4A4A;text-wrap:pretty"]],"k":[{"t":"x","v":"Летний большой воркшоп в 3 месяца не входит, он только в годовой Лаборатории."}]},{"t":"x","v":"\n          "}]},{"t":"x","v":"\n\n          "},{"t":"x","v":"\n\n          "},{"t":"el","tag":"div","a":[["style","display:flex;flex-direction:column;gap:10px"]],"k":[{"t":"x","v":"\n            "},{"t":"if","e":"directHref","k":[{"t":"el","tag":"a","a":[["href","{{ directHref }}"],["style","padding:19px;background:#0E0E0E;color:#fff;border-radius:16px;text-align:center;font-size:18px;font-weight:600;text-decoration:none"],["class","dc-hv1"]],"k":[{"t":"s","v":"{{ directLabel }}"}]}]},{"t":"el","tag":"a","a":[["href","{{ managerHref }}"],["style","{{ managerStyle }}"],["class","dc-hv1"],["target","_blank"],["rel","noopener noreferrer"]],"k":[{"t":"x","v":"Оформить через менеджера"}]},{"t":"x","v":"\n            "},{"t":"el","tag":"a","a":[["href","https://vitaliybuzhan.xl.ru/"],["style","padding:15px;border:1.5px solid #d6d6d6;color:#0E0E0E;border-radius:16px;text-align:center;font-size:16px;font-weight:500;text-decoration:none"],["class","dc-hv2"]],"k":[{"t":"x","v":"Нет, спасибо, остаюсь с курсом"}]},{"t":"x","v":"\n          "}]},{"t":"x","v":"\n          "},{"t":"el","tag":"p","a":[["style","text-align:center;font-size:14px;color:#4A4A4A"]],"k":[{"t":"x","v":"Разовый платеж, без автосписаний · 14 дней на возврат"}]},{"t":"x","v":"\n        "}]},{"t":"x","v":"\n      "}]}],[],[{"t":"if","e":"showWorkshop","k":[{"t":"el","tag":"p","a":[["style","font-size:15px;color:#4A4A4A"]],"k":[{"t":"x","v":"Воркшоп «Глобальный план» 10 января входит, если на эту дату действует доступ в Лабораторию."}]}]}]],"binds":[]};
const FONTS = ["https://fonts.googleapis.com/css2?family=Unbounded:wght@500;700;800&family=Golos+Text:wght@400;500;600&display=swap"];
let __doc;
// Пилотная цена Лаборатории на 3 месяца из Prodamus XL — 38 400 ₸. Рубли — пересчет на утверждении.
const PRICES = {
  rub: { price: 6990, full: 9290, sym: '₽' },
  kzt: { price: 38400, full: 51490, sym: '₸' }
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
    const deadlineMs = this.state.opened + OFFER_WINDOW_MS;
    const expired = (this.props.expired ?? false) || now >= deadlineMs;
    const cur = this.state.cur, P = PRICES[cur];
    const key = q.t && q.stage !== null ? cur + '-' + 'quarter-1' + '-' + (expired ? 2 : 1) : null;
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
      showWorkshop: q.t === "course",
      directHref, directLabel: cur === 'rub' ? 'Оплатить картой РФ' : 'Оплатить онлайн', managerStyle,
      managerHref: managerOfferHref(q.t, 'на 3 месяца', cur, expired),
      price: money(expired ? P.full : P.price),
      full: money(P.full)
    };
  }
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
  const deadline = comp.state.opened + OFFER_WINDOW_MS;
  let raised = comp.props.expired || Date.now() >= deadline;
  const tick = () => {
    const now = Date.now(), remaining = deadline - now;
    const next = Boolean(comp.props.expired || remaining <= 0);
    if (next !== raised) { raised = next; comp.setState({ now }); }
    const clock = root.querySelector('[data-oto-clock]');
    if (!clock) return;
    const sec = Math.max(0, Math.ceil(remaining / 1000));
    const time = [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60]
      .map(n => String(n).padStart(2, '0')).join(':');
    clock.hidden = next;
    const line = next ? '' : 'До повышения цены: ' + time;
    if (clock.textContent !== line) clock.textContent = line;
  };
  const id = setInterval(tick, 250);
  comp.componentWillUnmount = () => clearInterval(id);
  tick();
  return comp;
}
