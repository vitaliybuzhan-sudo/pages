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

const SPEC = {"props":{"tariff":"course","stage":"auto","expired":false,"videoLength":"4 мин"},"regions":[[{"t":"if","e":"showWorkshop","k":[{"t":"el","tag":"li","a":[["style","display:flex;gap:12px;align-items:flex-start"]],"k":[{"t":"el","tag":"span","a":[["aria-hidden","true"],["style","flex:none;width:22px;height:22px;margin-top:1px;border-radius:50%;background:#FFE7D6;color:#C25E14;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700"]],"k":[{"t":"x","v":"✓"}]},{"t":"el","tag":"span","a":[["style","display:flex;flex-direction:column;gap:2px"]],"k":[{"t":"el","tag":"span","a":[["style","font-weight:500"]],"k":[{"t":"x","v":"Воркшоп «Глобальный план»"}]},{"t":"el","tag":"span","a":[["style","font-size:14px;color:#4A4A4A"]],"k":[{"t":"x","v":"10 января, 6 часов живой работы"}]}]}]}]}],[{"t":"if","e":"active","k":[{"t":"x","v":"\n        "},{"t":"el","tag":"div","a":[["style","display:flex;flex-direction:column;gap:22px"]],"k":[{"t":"x","v":"\n          "},{"t":"el","tag":"div","a":[["style","display:flex;flex-direction:column;gap:8px"]],"k":[{"t":"x","v":"\n            "},{"t":"el","tag":"div","a":[["role","group"],["aria-label","Валюта"],["style","align-self:flex-start;display:flex;gap:4px;padding:4px;margin-bottom:6px;border:1px solid #d6d6d6;border-radius:999px"]],"k":[{"t":"for","e":"curBtns","as":"c","k":[{"t":"el","tag":"button","a":[["type","button"],["onClick","{{ c.pick }}"],["aria-pressed","{{ c.on }}"],["style","{{ c.style }}"]],"k":[{"t":"s","v":"{{ c.label }}"}]}]}]},{"t":"x","v":"\n            "},{"t":"el","tag":"span","a":[["style","font-size:15px;color:#4A4A4A"]],"k":[{"t":"x","v":"Доплата"}]},{"t":"x","v":"\n            "},{"t":"el","tag":"span","a":[["style","font-family:Unbounded,sans-serif;font-weight:800;font-size:clamp(38px,6vw,52px);line-height:1;font-variant-numeric:tabular-nums;white-space:nowrap"]],"k":[{"t":"s","v":"{{ topUp }}"}]},{"t":"x","v":"\n            "},{"t":"el","tag":"p","a":[["style","font-size:16px;line-height:1.45;color:#4A4A4A;text-wrap:pretty"]],"k":[{"t":"s","v":"Курс уже оплачен, вы доплачиваете только разницу. Всего за год — {{ total }} вместо "},{"t":"el","tag":"s","a":[],"k":[{"t":"s","v":"{{ full }}"}]},{"t":"x","v":"."}]},{"t":"x","v":"\n          "}]},{"t":"x","v":"\n\n          "},{"t":"el","tag":"div","a":[["style","display:flex;gap:12px;align-items:flex-start;padding:14px 16px;background:#F4F4F2;border-radius:16px"]],"k":[{"t":"x","v":"\n            "},{"t":"el","tag":"svg","a":[["width","20"],["height","20"],["viewBox","0 0 20 20"],["aria-hidden","true"],["style","flex:none;margin-top:1px"]],"k":[{"t":"el","tag":"circle","a":[["cx","10"],["cy","10"],["r","8.25"],["fill","none"],["stroke","#0E0E0E"],["stroke-width","1.5"]],"k":[]},{"t":"el","tag":"path","a":[["d","M10 5.5V10l3 2"],["fill","none"],["stroke","#0E0E0E"],["stroke-width","1.5"],["stroke-linecap","round"]],"k":[]}]},{"t":"x","v":"\n            "},{"t":"el","tag":"div","a":[["style","display:flex;flex-direction:column;gap:2px"]],"k":[{"t":"x","v":"\n              "},{"t":"el","tag":"span","a":[["style","font-size:16px;font-weight:600"]],"k":[{"t":"s","v":"Осталось {{ left }}"}]},{"t":"x","v":"\n              "},{"t":"el","tag":"span","a":[["style","font-size:14px;color:#4A4A4A"]],"k":[{"t":"s","v":"Действует до {{ deadline }}"}]},{"t":"x","v":"\n            "}]},{"t":"x","v":"\n          "}]},{"t":"x","v":"\n\n          "},{"t":"el","tag":"div","a":[["style","display:flex;flex-direction:column;gap:10px"]],"k":[{"t":"x","v":"\n            "},{"t":"el","tag":"a","a":[["href","#"],["style","padding:19px;background:#0E0E0E;color:#fff;border-radius:16px;text-align:center;font-size:18px;font-weight:600;text-decoration:none"],["class","dc-hv2"]],"k":[{"t":"x","v":"Добавить Лабораторию"}]},{"t":"x","v":"\n            "},{"t":"el","tag":"a","a":[["href","/plan-2027-lab-3"],["style","padding:15px;border:1.5px solid #d6d6d6;color:#0E0E0E;border-radius:16px;text-align:center;font-size:16px;font-weight:500;text-decoration:none"],["class","dc-hv3"]],"k":[{"t":"x","v":"Нет, спасибо, остаюсь с курсом"}]},{"t":"x","v":"\n          "}]},{"t":"x","v":"\n          "},{"t":"el","tag":"p","a":[["style","text-align:center;font-size:14px;color:#4A4A4A"]],"k":[{"t":"x","v":"Разовый платеж, без автосписаний · 14 дней на возврат"}]},{"t":"x","v":"\n        "}]},{"t":"x","v":"\n      "}]}],[{"t":"if","e":"expired","k":[{"t":"x","v":"\n        "},{"t":"el","tag":"div","a":[["style","display:flex;flex-direction:column;gap:14px"]],"k":[{"t":"x","v":"\n          "},{"t":"el","tag":"p","a":[["style","font-size:17px;line-height:1.45;font-weight:500"]],"k":[{"t":"x","v":"Срок предложения закончился."}]},{"t":"x","v":"\n          "},{"t":"el","tag":"p","a":[["style","font-size:16px;line-height:1.45;color:#4A4A4A"]],"k":[{"t":"x","v":"Курс остается вашим. Лаборатория откроется в следующий набор по обычной цене. Если есть вопросы, напишите "},{"t":"el","tag":"a","a":[["href","https://t.me/vitaliybuzhancom"]],"k":[{"t":"x","v":"менеджеру в Телеграм"}]},{"t":"x","v":"."}]},{"t":"x","v":"\n          "},{"t":"el","tag":"a","a":[["href","#"],["style","padding:16px;background:#0E0E0E;color:#fff;border-radius:16px;text-align:center;font-size:16px;font-weight:600;text-decoration:none"],["class","dc-hv4"]],"k":[{"t":"x","v":"Перейти к курсу"}]},{"t":"x","v":"\n        "}]},{"t":"x","v":"\n      "}]}]],"binds":[{"a":[],"text":"Виталий о Лаборатории · {{ videoLength }}"}]};
const FONTS = ["https://fonts.googleapis.com/css2?family=Unbounded:wght@500;700;800&family=Golos+Text:wght@400;500;600&display=swap"];
let __doc;
// Цены курса по этапам — как на лендинге. Итог за Лабораторию для участников потока — как $299.
// LAB_TOTAL и LAB_FULL (как $399) — пересчет на утверждении.
const PRICES = {
  rub: { course: [2990, 6290, 12990], ws: [11290, 14490, 20990], total: 24490, full: 32990, sym: '₽' },
  kzt: { course: [16490, 33990, 69990], ws: [60990, 78990, 113990], total: 132990, full: 177990, sym: '₸' }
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
  state = { now: Date.now(), cur: Component.detectCur(), q: Component.readQuery() };
  // Валюта по умолчанию: тенге для часовых поясов Казахстана, рубли для остальных
  static detectCur() {
    let tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    return ['Asia/Almaty', 'Asia/Qostanay', 'Asia/Aqtobe', 'Asia/Aqtau', 'Asia/Atyrau', 'Asia/Oral', 'Asia/Qyzylorda'].indexOf(tz) >= 0 ? 'kzt' : 'rub';
  }
  // На платформе тариф и время оплаты приходят в адресе: ?t=course|ws&paid=<время оплаты>
  static readQuery() {
    try {
      const s = new URLSearchParams(window.location.search);
      const paid = s.get('paid');
      const ms = paid ? (/^\d+$/.test(paid) ? Number(paid) : Date.parse(paid)) : NaN;
      return { t: s.get('t'), paid: isNaN(ms) ? null : ms };
    } catch (e) { return { t: null, paid: null }; }
  }
  componentDidMount() { this.t = setInterval(() => this.setState({ now: Date.now() }), 60000); }
  componentWillUnmount() { clearInterval(this.t); }
  renderVals() {
    const q = this.state.q, now = this.state.now;
    const tariff = q.t === 'ws' || q.t === 'course' ? q.t : (this.props.tariff ?? 'course');
    const paid = q.paid ?? now;
    const ends = [new Date('2026-12-18T00:00:00+03:00').getTime(), new Date('2027-01-01T00:00:00+03:00').getTime()];
    const st = this.props.stage ?? 'auto';
    const stage = st !== 'auto' ? Number(st) : paid < ends[0] ? 0 : paid < ends[1] ? 1 : 2;
    const deadlineMs = paid + 48 * 3600 * 1000;
    const expired = (this.props.expired ?? false) || now > deadlineMs;
    const cur = this.state.cur, P = PRICES[cur];
    const money = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' ' + P.sym;
    const d = new Date(deadlineMs), pad = n => String(n).padStart(2, '0');
    const curBtns = [['rub', '₽ Рубли'], ['kzt', '₸ Тенге']].map(([id, label]) => ({
      label, on: id === cur ? 'true' : 'false',
      style: 'padding:7px 14px;border:0;border-radius:999px;font:inherit;font-size:14px;font-weight:600;cursor:pointer;transition:background .2s,color .2s;' + (id === cur ? 'background:#0E0E0E;color:#fff' : 'background:transparent;color:#4A4A4A'),
      pick: () => this.setState({ cur: id })
    }));
    return {
      curBtns,
      active: !expired,
      expired,
      showWorkshop: tariff === 'course',
      topUp: money(P.total - P[tariff][stage]),
      total: money(P.total),
      full: money(P.full),
      left: leftText(deadlineMs - now),
      deadline: d.getDate() + ' ' + MONTHS[d.getMonth()] + ', ' + pad(d.getHours()) + ':' + pad(d.getMinutes()),
      videoLength: this.props.videoLength ?? '4 мин'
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
  return mount(root, wrap, Component, SPEC);
}
