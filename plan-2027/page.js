// Антихрупкое планирование — поток 4 января. Собрано из Claude Design конвертером dc2gh: разметка в sections/, логика ниже.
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
  const regions = Array.from(root.querySelectorAll('dc-r')).map((el) => ({ el, tpl: spec.regions[el.dataset.r], html: null, h: [], clockText: null }));
  const binds = Array.from(root.querySelectorAll('[data-bind]')).map((el) => ({ el, b: spec.binds[el.dataset.bind], last: {} }));
  // Bound elements start with their build-time values, so a value only gets written when it really changes.
  binds.forEach((x) => { for (const [k] of x.b.a) x.last[k] = undefined; });
  let comp, vals, pending = false;
  const doRender = () => {
    pending = false;
    vals = comp.renderVals();
    const closedNote = root.getElementById('ap-sales-closed');
    if (closedNote) closedNote.hidden = !vals.salesClosed;
    wrap.classList.toggle('ap-ru-ready', vals.ruReady);
    wrap.classList.toggle('ap-rub-display', vals.isRub);
    for (const r of regions) {
      const number = r.el.dataset.r;
      const visible = number === '0' ? vals.showCountdown : number === '2' && vals.discount;
      if (visible && patchClock(r, vals)) continue;
      const h = [];
      const html = render(r.tpl, vals, h);
      r.h = h;
      if (html === r.html) continue;
      // keep keyboard focus on the same control after a re-render
      const ae = root.activeElement, fi = ae && r.el.contains(ae) ? ae.getAttribute('data-h') : null;
      r.el.innerHTML = html;
      r.html = html;
      r.clockText = visible ? findClockText(r) : null;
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
  // Timer ticks only change existing text nodes. Dynamic controls and review regions
  // are rendered at real state transitions, not on every second.
  const clockRegions = regions.filter((r) => r.el.dataset.r === '0' || r.el.dataset.r === '2');
  const tick = () => {
    const now = Date.now(), clock = clockAt(now, comp.props);
    if (clock.stage !== vals.stage || clock.showCountdown !== vals.showCountdown
      || (!!checkoutAt(now, 'course', 'ru')) !== vals.ruReady
      || (!!checkoutAt(now, 'course', 'world')) !== vals.worldReady) {
      comp.setState({});
      return;
    }
    for (const r of clockRegions) {
      if ((r.el.dataset.r === '0' ? clock.showCountdown : clock.stage < 2) && !patchClock(r, clock)) {
        comp.setState({});
        break;
      }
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
  comp.__tick = tick;
  doRender();
  wrap.classList.add('dc-ready');
  if (comp.componentDidMount) comp.componentDidMount();
  return comp;
}

function findClockText(region) {
  const spans = Array.from(region.el.querySelectorAll('span')).filter((el) =>
    el.childNodes.length === 1 && el.firstChild.nodeType === 3
  );
  const expected = region.el.dataset.r === '0' ? 9 : 2;
  return spans.length === expected ? spans.map((el) => el.firstChild) : null;
}

function patchClock(region, clock) {
  if (!region.clockText) return false;
  const text = region.el.dataset.r === '0'
    ? [clock.countdownLabel, ...clock.countdown.flatMap(({v, l}) => [v, l])]
    : [clock.stageLabel, clock.stageLeft];
  text.forEach((value, i) => {
    const node = region.clockText[i], next = String(value);
    if (node.data !== next) node.data = next;
  });
  return true;
}

class DCLogic {
  constructor(props) { this.props = props || {}; }
  setState(patch) {
    if (typeof patch === 'function') patch = patch(this.state);
    this.state = Object.assign({}, this.state, patch);
    if (this.__schedule) this.__schedule();
  }
}

const SPEC = {"props":{"showCountdown":true,"startDate":"2027-01-04T00:00:00+03:00","openFirstModule":true,"currency":"auto"},"regions":[[{"t":"if","e":"showCountdown","k":[{"t":"x","v":"\n        "},{"t":"el","tag":"div","a":[["style","display:flex;flex-direction:column;gap:10px;padding-top:8px"]],"k":[{"t":"x","v":"\n          "},{"t":"el","tag":"span","a":[["style","font-size:14px;font-weight:500;line-height:1.45"]],"k":[{"t":"s","v":"{{ countdownLabel }}"}]},{"t":"x","v":"\n          "},{"t":"el","tag":"div","a":[["style","display:flex;gap:8px"]],"k":[{"t":"x","v":"\n            "},{"t":"for","e":"countdown","as":"c","k":[{"t":"x","v":"\n              "},{"t":"el","tag":"div","a":[["style","flex:1 1 0;min-width:0;max-width:96px;padding:10px 6px;background:rgba(14,14,14,.08);border-radius:14px;display:flex;flex-direction:column;align-items:center;gap:2px"]],"k":[{"t":"x","v":"\n                "},{"t":"el","tag":"span","a":[["style","font-family:Unbounded,sans-serif;font-weight:700;font-size:28px;font-variant-numeric:tabular-nums"]],"k":[{"t":"s","v":"{{ c.v }}"}]},{"t":"x","v":"\n                "},{"t":"el","tag":"span","a":[["style","font-size:13px;line-height:1.4"]],"k":[{"t":"s","v":"{{ c.l }}"}]},{"t":"x","v":"\n              "}]},{"t":"x","v":"\n            "}]},{"t":"x","v":"\n          "}]},{"t":"x","v":"\n        "}]},{"t":"x","v":"\n      "}]}],[{"t":"if","e":"discount","k":[{"t":"x","v":"\n      "},{"t":"el","tag":"p","a":[["style","max-width:760px;margin-top:calc(-1 * clamp(8px,2vw,24px));font-size:clamp(17px,1.9vw,20px);line-height:1.45"]],"k":[{"t":"x","v":"Мы решили сделать курс максимально доступным. Чем раньше вы записываетесь, тем выгоднее цена."}]},{"t":"x","v":"\n    "}]}],[{"t":"if","e":"discount","k":[{"t":"x","v":"\n      "},{"t":"el","tag":"div","a":[["style","display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;padding:12px 20px;border-radius:18px;background:rgba(255,158,89,.12);width:fit-content;max-width:100%"]],"k":[{"t":"x","v":"\n        "},{"t":"el","tag":"span","a":[["class","ap-dot"],["aria-hidden","true"],["style","width:8px;height:8px;border-radius:999px;background:#FF9E59"]],"k":[]},{"t":"x","v":"\n        "},{"t":"el","tag":"span","a":[["style","font-size:16px;line-height:1.4"]],"k":[{"t":"s","v":"{{ stageLabel }}"}]},{"t":"x","v":"\n        "},{"t":"el","tag":"span","a":[["style","font-family:Unbounded,sans-serif;font-weight:700;font-size:18px;color:#FF9E59;font-variant-numeric:tabular-nums"]],"k":[{"t":"s","v":"{{ stageLeft }}"}]},{"t":"x","v":"\n      "}]},{"t":"x","v":"\n      "}]}],[{"t":"for","e":"curDark","as":"c","k":[{"t":"el","tag":"button","a":[["type","button"],["onClick","{{ c.pick }}"],["aria-pressed","{{ c.on }}"],["style","{{ c.style }}"]],"k":[{"t":"s","v":"{{ c.label }}"}]}]}],[{"t":"if","e":"discount","k":[{"t":"el","tag":"span","a":[["style","font-family:Unbounded,sans-serif;font-weight:600;font-size:20px;line-height:1;color:#6b6b6b;text-decoration:line-through;text-decoration-thickness:2px"]],"k":[{"t":"s","v":"{{ course.full }}"}]}]}],[{"t":"if","e":"discount","k":[{"t":"el","tag":"span","a":[["style","{{ course.badgeStyle }}"]],"k":[{"t":"s","v":"{{ course.off }}"}]}]}],[{"t":"if","e":"discount","k":[{"t":"el","tag":"span","a":[["style","font-size:14px;line-height:1.45;color:#4A4A4A"]],"k":[{"t":"s","v":"{{ course.next }}"}]}]}],[{"t":"if","e":"discount","k":[{"t":"el","tag":"span","a":[["style","font-family:Unbounded,sans-serif;font-weight:600;font-size:20px;line-height:1;color:#4A4A4A;text-decoration:line-through;text-decoration-thickness:2px"]],"k":[{"t":"s","v":"{{ ws.full }}"}]}]}],[{"t":"if","e":"discount","k":[{"t":"el","tag":"span","a":[["style","{{ ws.badgeStyle }}"]],"k":[{"t":"s","v":"{{ ws.off }}"}]}]}],[{"t":"if","e":"discount","k":[{"t":"el","tag":"span","a":[["style","font-size:14px;line-height:1.45;color:#2E2E2E"]],"k":[{"t":"s","v":"{{ ws.next }}"}]}]}],[{"t":"for","e":"reviewFilters","as":"f","k":[{"t":"x","v":"\n            "},{"t":"el","tag":"button","a":[["type","button"],["onClick","{{ f.pick }}"],["style","{{ f.style }}"]],"k":[{"t":"s","v":"{{ f.label }} "},{"t":"el","tag":"span","a":[["style","{{ f.countStyle }}"]],"k":[{"t":"s","v":"{{ f.count }}"}]}]},{"t":"x","v":"\n          "}]}],[{"t":"for","e":"reviewCards","as":"r","k":[{"t":"x","v":"\n            "},{"t":"el","tag":"figure","a":[["style","margin:0 0 16px;break-inside:avoid;background:#F4F4F2;border-radius:24px;padding:24px;display:flex;flex-direction:column;gap:14px"]],"k":[{"t":"x","v":"\n              "},{"t":"el","tag":"div","a":[["style","{{ r.bodyStyle }}"]],"k":[{"t":"x","v":"\n                "},{"t":"for","e":"r.items","as":"it","k":[{"t":"x","v":"\n                  "},{"t":"el","tag":"div","a":[["style","display:flex;flex-direction:column;gap:4px"]],"k":[{"t":"x","v":"\n                    "},{"t":"if","e":"it.hasLesson","k":[{"t":"el","tag":"span","a":[["style","font-size:13px;line-height:1.4;color:#6b6b6b"]],"k":[{"t":"s","v":"{{ it.lesson }}"}]}]},{"t":"x","v":"\n                    "},{"t":"el","tag":"span","a":[["style","font-size:16px;line-height:1.55;text-wrap:pretty"]],"k":[{"t":"s","v":"{{ it.text }}"}]},{"t":"x","v":"\n                  "}]},{"t":"x","v":"\n                "}]},{"t":"x","v":"\n              "}]},{"t":"x","v":"\n              "},{"t":"if","e":"r.long","k":[{"t":"x","v":"\n                "},{"t":"el","tag":"button","a":[["type","button"],["onClick","{{ r.toggle }}"],["style","align-self:flex-start;padding:0;border:0;background:none;font:inherit;font-size:16px;font-weight:600;color:#B3541E;cursor:pointer"]],"k":[{"t":"s","v":"{{ r.toggleLabel }}"}]},{"t":"x","v":"\n              "}]},{"t":"x","v":"\n              "},{"t":"el","tag":"figcaption","a":[["style","font-weight:600"]],"k":[{"t":"s","v":"{{ r.name }}"}]},{"t":"x","v":"\n            "}]},{"t":"x","v":"\n          "}]}],[{"t":"if","e":"reviewsMore","k":[{"t":"x","v":"\n          "},{"t":"el","tag":"button","a":[["type","button"],["onClick","{{ showMoreReviews }}"],["style","align-self:center;padding:16px 24px;border:1.5px solid #0E0E0E;border-radius:999px;background:transparent;font:inherit;font-weight:600;font-size:16px;color:#0E0E0E;transition:background .2s ease;cursor:pointer"]],"k":[{"t":"s","v":"{{ reviewsMoreLabel }}"}]},{"t":"x","v":"\n        "}]}]],"binds":[{"a":[["open","{{ openFirst }}"]]},{"a":[],"text":"{{ course.price }}"},{"a":[["href","{{ courseWorldUrl }}"],["style","{{ courseWorldStyle }}"]]},{"a":[["href","{{ courseRuUrl }}"],["style","{{ courseRuStyle }}"]]},{"a":[],"text":"{{ ws.price }}"},{"a":[["href","{{ workshopWorldUrl }}"],["style","{{ workshopWorldStyle }}"]]},{"a":[["href","{{ workshopRuUrl }}"],["style","{{ workshopRuStyle }}"]]},{"a":[["href","{{ lessonUrl }}"]]},{"a":[["href","{{ lessonUrl }}"]]},{"a":[],"text":"{{ courseRuInvoice }}"},{"a":[],"text":"{{ workshopRuInvoice }}"}]};
const FONTS = ["https://fonts.googleapis.com/css2?family=Unbounded:wght@400;500;700;800&family=Golos+Text:wght@400;500;600&display=swap"];
let __doc;
const REVIEWS = [{"n": "Илья", "g": ["O"], "i": [{"l": "Модуль 7 · «Советы для невротика»", "t": "Спасибо большое за курс! Это действительно огромная работа. Такого я нигде не встречал: все интересующие аспекты планирования собраны в одном месте, структурированы и объяснены. Просто вау, совершенно волшебная работа! Для себя вынес много полезного. Никогда не приходило в голову, что системы планирования бывают разные и что система маленьких шагов лишь одна из них и подходит не всегда. Узнал о системе ценностей Шварца, о темпераменте по Большой пятерке и о том, что неопределенность, оказывается, можно анализировать, а не идти в нее с закрытыми глазами и бояться. Думаю, вы помогли мне справиться с высоким нейротизмом и привести жизнь в больший порядок. Все началось со случайного видео в ТикТоке, потом я с нетерпением ждал каждое правило для невротика, применял советы в жизни — и вот прошел ваш курс. Благодарен, что нашел вас в этом информационном хаосе."}]}, {"n": "Антон", "g": ["O"], "i": [{"l": "Модуль 7 · «Советы для невротика»", "t": "Колоссально полезный курс с кучей нужной и важной информации. Он закрывает долго мучившие проблемы, объемно, фундаментально и предметно раскрывает твою личность, развеивает мифы о планировании, разбивает огромную кучу своих блоков, заблуждений и дезадаптивных убеждений. Просто нет слов, насколько потрясающе, результат-ориентированно, технично, масштабно и без капли воды все сделано. По-настоящему высший разряд, Виталий, огромное спасибо."}]}, {"n": "Галина", "g": ["S"], "i": [{"l": "", "t": "Антихрупкое планирование! Он оказался сильно объемнее и глубже, чем я ожидала. Я увидела планирование абсолютно под другим углом, поняла, что я нормальная, просто раньше у меня были неподходящие системы. Также я не задумывалась раньше о наличии антихрупкости — и это было открытием для меня, принципы и свойства таких систем. Я рекомендую этот тренинг всем, кому кажется, что он не умеет планировать свою жизнь. После него картина сильно прояснится."}]}, {"n": "Ирина Т.", "g": ["S", "V", "T", "O"], "i": [{"l": "Модуль 1 · «Что такое планирование»", "t": "Начинаю понимать, что я пишу списки дел, дополняю их, что-то выполняю, что-то нет. Но вот так, чтобы именно планировать на год, на несколько лет — нет. Кажется: как планировать, если неизвестно, что будет завтра? Но все же лучше планировать, поэтому я здесь."}, {"l": "Модуль 1 · «Неочевидные плюшки планирования»", "t": "Очень важно: снижение когнитивной нагрузки. Спасибо вам за такую скрупулезную работу, Виталий!"}, {"l": "Модуль 2 · «Почему так сложно найти время на свои цели?»", "t": "Очень точно. Спасибо, что структурировали все эти наблюдения в один урок. Слушая вас, понимаю все больше, что именно свои цели никогда целенаправленно не формулировала. Очень рада, что есть возможность провести качественную ревизию своих целей и жизни в целом."}, {"l": "Модуль 3 · «Теория базовых ценностей Шварца»", "t": "Урок интересный, подозреваю, что мой нейротизм вызван в значительной мере конфликтом ценностей. Буду разбираться. Спасибо!"}, {"l": "Модуль 4 · «Элемент: Глобальный план»", "t": "Очень полезный урок. Когда это сформулировано так четко человеком, к которому уже давно сформировано доверие, знание воспринимается лучше. Этот урок можно прослушивать в моменты слабости. Очень отозвалась мысль, что важно двигаться в направлении цели и в процессе движения цель уточняется."}, {"l": "Модуль 4 · «Жизнь нелинейна»", "t": "Прохождение тренинга еще не завершено, но уже сейчас, в последние месяцы, замечаю больше осознанности даже в мелочах. И как результат — тревога уходит. Виталий, благодарю вас за то, что помогаете мне узнавать себя."}, {"l": "Модуль 5 · «Как из глобального плана сделать локальные задачи»", "t": "Как вы четко разложили глобальный план на составляющие его компоненты! В процессе тренинга поняла, что одна из значительных моих проблем — размытое понимание того, сколько я могу работать. Знала, что не все дни одинаковые, но прессовала себя, а если эффект был низкий, мучила себя чувством вины. Второй важный для меня момент — замеры продуктивности. Для невротика это просто необходимо."}, {"l": "Модуль 5 · «Что делает планирование антихрупким»", "t": "Как результат прохождения тренинга на сегодня могу отметить, что удается сохранять агентность в дни, когда все идет не по плану. Еще совсем недавно такие неудачные дни сильно размывали мою уверенность в себе и бывало, что перерастали в неуправляемые периоды. Тренинг очень помогает. Спасибо!"}]}, {"n": "Зарина", "g": ["S", "V", "T", "O"], "i": [{"l": "Модуль 1 · «Зачем вообще что-то планировать?»", "t": "Прекрасное начало. Думаю, что прослушаю еще раз. Благодарю, Виталий!"}, {"l": "Модуль 1 · «Зачем вообще что-то планировать?»", "t": "Прослушала еще раз. В части про фреймворк мне стало сильно легче: будто получила от Виталия позволение назвать что-то «неважным». Благодарю!"}, {"l": "Модуль 1 · «Неочевидные плюшки планирования»", "t": "Виталий, спасибо большое. Помимо правильно укладывающегося понимания планирования, я, словно пазлы, собираю ответы на немые вопросы и внутренние переживания. Благодарю!"}, {"l": "Модуль 1 · «Почему универсальное планирование не работает»", "t": "Еще раз убедилась, что делала все верно, когда внутри не соглашалась на «рабочую систему». На уроке я будто получила подтверждение от авторитетного мнения. Спасибо, Виталий!"}, {"l": "Модуль 1 · «Типология систем управления временем»", "t": "Урок классный. Для меня был каким-то поддерживающим и где-то даже вдохновляющим. Благодарю!"}, {"l": "Модуль 1 · «Почему планирования нельзя избежать»", "t": "Хочу научиться планировать. Как хорошо, что я здесь с вами, Виталий. Ваш труд неоценим словами. Я впервые за кучу пройденных курсов почувствовала от эксперта такое желание по-настоящему помочь людям справиться с их задачами, найти и дать по-настоящему рабочее решение. Я чувствую, что здесь меня понимают и, что еще очень важно, мне здесь не страшно — мне здесь безопасно."}, {"l": "Модуль 2 · «Как нам навязывают чужой сценарий жизни?»", "t": "Узнала себя в том, что я просто отрицаю и противостою любому другому сценарию, не имея своего собственного. Это было и больно, и освобождающе одновременно. Благодарю, Виталий."}, {"l": "Модуль 3 · «Теория базовых ценностей Шварца»", "t": "Я поняла, почему была и прокрастинация, и ничего будто не ладилось: у меня просто полный замес из всех ценностей. Очень хочу разобраться, определиться, наконец получить ясность и качественное движение вперед."}]}, {"n": "Никита", "g": ["O"], "i": [{"l": "", "t": "Благодаря курсу Виталия я смог в еще большей степени упорядочить свою жизнь и посмотреть в будущее без страха. Жить стало не проще, но заметно лучше, спасибо!"}]}, {"n": "Алена", "g": ["S", "O"], "i": [{"l": "Модуль 1 · «Зачем вообще что-то планировать?»", "t": "Виталий, моя благодарность за ваш труд. С первого урока поняла, где «собака порылась». Обязательно буду переслушивать, хотя уже сейчас делаю конспект."}, {"l": "Модуль 1 · «Неочевидные плюшки планирования»", "t": "Виталий, спасибо за ценную информацию. Обобщающая мысль меня словно отрезвила. Распечатаю и повешу перед глазами."}, {"l": "Модуль 1 · «Основные проблемы»", "t": "У меня всегда «план ради плана», а потом «плана нет» :) А потом обратно. Так и хожу туда-сюда."}, {"l": "Модуль 1 · «Почему универсальное планирование не работает»", "t": "Я скажу так: после этого урока я приняла решение сделать апгрейд марафона. Ценность для меня понятна. Это невероятно. Спасибо, Виталий."}, {"l": "Модуль 1 · «Системы и инструменты»", "t": "Я тот самый любитель блокнотов. Но я люблю их только заводить и писать «план ради плана». А потом то блокнот неудобный, то план провальный :)"}, {"l": "Модуль 1 · «Почему планирования нельзя избежать»", "t": "Спасибо, Виталий, за ту работу, что вы проделывали и будете проделывать. Для меня это бесценная информация, абсолютно нужные и важные знания, которые я бы, скорее всего, не смогла собрать и консолидировать так безупречно и так доступно."}]}, {"n": "Мурат", "g": ["T", "O"], "i": [{"l": "Модуль 1 · «Основные проблемы»", "t": "Все предельно понятно. Сложилось ощущение, что через многое из этого я проходил и в итоге получал хронический стресс или выгорание."}, {"l": "Модуль 2 · «Задаем правильный вопрос»", "t": "Оказывается, я в правильном направлении, просто иду к этому очень медленно. Большое вам спасибо, Виталий. До этого марафона был страх, что я в стагнации. (…) Жизнь нелинейна, и бывают спады, но каждый раз я быстрее прихожу в себя, и уже осознанно. Марафон очень полезный, дает новые инструменты и пищу для размышлений. И лично мне усиливает чувство самоценности."}]}, {"n": "Ирина", "g": ["V", "O"], "i": [{"l": "", "t": "Очень продуктивный подход к теме планирования. Прежде всего рассматривается вопрос: зачем это нужно каждому конкретному человеку того или иного психотипа. То есть в ходе тренинга участник получает возможность разобраться, прежде всего, со своей системой ценностей, определить круг своих потребностей и уже исходя из этого строить планы и далее подбирать подходящие инструменты для их реализации. Это глубинная необходимая работа, так как часто причиной неспешной реализации наших планов является их чуждость, навязанность нам. Тренинг четко организован, есть чат для общения участников, что очень поддерживает на всех этапах его прохождения. Очень рекомендую, если вам знакомо чувство неудовлетворенности собой и тем, как складывается жизнь."}]}, {"n": "Полина", "g": ["S", "V", "O"], "i": [{"l": "Модуль 1 · «Типология систем управления временем»", "t": "Рада узнать, что календарные системы планирования подходят не всем. А то я думала, что со мной непорядок :)"}, {"l": "Модуль 2 · «Почему так сложно найти время на свои цели?»", "t": "Все в точку! Почти каждый пункт про меня, если такое возможно :)"}, {"l": "Модуль 7 · «Советы для невротика»", "t": "Спасибо, Виталий! Курс копнул так глубоко, что стали видны геологические пласты устройства личности. Последний урок прямо в точку и очень важен. Впрочем, как и многие уроки этого курса."}]}, {"n": "Татьяна Г.", "g": ["S", "O"], "i": [{"l": "Модуль 4 · «Элемент: Инструменты планирования»", "t": "Как складно, логично и естественно все это начинает вписываться. Когда за жизнь уже пробовал разное, можно прислушаться к себе и почувствовать: вот это прям твое. Оно даже на этапе обсуждения не вызывает дискомфорта и сопротивления, и становится понятно, как с этим всем работать. Спасибо огромное за проделанную работу."}, {"l": "Модуль 4 · «Элемент: Глобальный план»", "t": "Этот урок мне нужно слушать как мантру и напутствие на каждый день, спасибо."}, {"l": "Модуль 4 · «Жизнь нелинейна»", "t": "Как я вовремя попала на этот тренинг! Он очень помогает понять, куда и как я могу двигаться, и чуть ли не пошагово описывает маршрут. Спасибо огромное."}]}, {"n": "Константин", "g": ["S", "O"], "i": [{"l": "", "t": "Тренинг «Антихрупкое планирование» позволяет каждому сначала лучше узнать себя, свои сильные и слабые стороны, над чем необходимо работать, а затем понять, какие системы планирования, инструменты подходят именно для вас, и на основе полученных знаний на практическом Воркшопе уже можно с большей уверенностью и пониманием себя строить долгосрочные цели, взять под контроль свою жизнь."}]}, {"n": "Елена", "g": ["V", "O"], "i": [{"l": "Модуль 1 · «Почему планирования нельзя избежать»", "t": "Просмотрела весь модуль на одном дыхании! Мир не изменился, но я смотрю на него уже по-другому — это как резкость в бинокле отрегулировать :) Благодарю вас, Виталий, и очень жду продолжения."}, {"l": "Модуль 2 · «Обзор системы координат»", "t": "Виталий, спасибо за разъяснения по поводу черт личности: что такое интеллект, открытость и так далее в контексте наших занятий. Теперь все встало на свои места :)"}]}, {"n": "Саулюс", "g": ["T"], "i": [{"l": "Модуль 2 · «Что делать когда заканчивается энтузиазм?»", "t": "Вот тут все прям про меня. Быстро загораюсь, а потом, когда надо делать, доделываю на силе воли, с негативным энтузиазмом, и вместо радости за результат всех и все проклинаю. Где нет «надо» и «обязательно», без раздумий бросаю одну тему и погружаюсь в другую, как только первая перестала быть интересной. Теперь понятно почему. Очень хорошо, что записался на этот курс. Уже одно это окупило ту цену, что заплатил!"}]}, {"n": "Андрей", "g": ["V"], "i": [{"l": "", "t": "Курс содержит множество интересных материалов, позволяющих лучше понять, каковы наши ценности, чего мы хотим и как этого достичь."}]}, {"n": "Валентина", "g": ["T", "O"], "i": [{"l": "Модуль 2 · «Что если я особенный? (СДВГ и остальные ярлыки)»", "t": "Мне очень импонирует такая точка зрения."}, {"l": "Модуль 2 · «Задаем правильный вопрос»", "t": "Большое уважение к объему знаний и детализированности подхода Виталия. Бегу скорее слушать третий модуль."}]}, {"n": "Анна Л.", "g": ["O"], "i": [{"l": "Модуль 1 · «Почему планирования нельзя избежать»", "t": "Виталий, большое спасибо за этот модуль! Многое стало понятно, увидела свои «слепые пятна». Пересматриваю свое отношение к планированию. Очень рада участию в этом курсе."}]}, {"n": "Ирина Ш.", "g": ["V", "O"], "i": [{"l": "Модуль 1 · «Неочевидные плюшки планирования»", "t": "Виталий, огромная благодарность вам за этот урок. Это очень ценная информация, которая дает другой угол зрения на жизнь! У меня даже слезы наворачиваются."}, {"l": "Модуль 2 · «Почему так сложно найти время на свои цели?»", "t": "Супер урок, теперь понятно, почему свои цели так трудно даются и я их саботирую."}]}, {"n": "Салтанат", "g": ["S"], "i": [{"l": "Модуль 1 · «Почему универсальное планирование не работает»", "t": "Спасибо, что все так досконально! Теперь мне понятно, что я не поломанная какая-то из-за того, что у меня не работает универсальное планирование. Мне просто надо узнать себя, и все."}]}, {"n": "Лина", "g": ["T"], "i": [{"l": "Модуль 2 · «Что если я особенный? (СДВГ и остальные ярлыки)»", "t": "Это наиважнейший урок на данный момент. Отношение к себе как к динамичной системе с подвижными частями дает больше силы и устойчивости, чем ощущение себя «каким-то», где сразу оправдания, попустительство и жалость."}]}, {"n": "Амантай", "g": ["S"], "i": [{"l": "Модуль 1 · «Системы и инструменты»", "t": "Отличную вещь для себя открыл — «систему планирования». Часто на мотивации, не подумав, скачиваешь очередной инструмент планирования и думаешь: вот оно. Но без устоявшейся системы все и правда работало максимум месяц."}]}, {"n": "Михаил", "g": ["S", "T"], "i": [{"l": "Модуль 1 · «Что такое планирование»", "t": "Я никогда не планировал, потому что всегда считал, что не имеешь права отступать от намеченного плана."}, {"l": "Модуль 1 · «Неочевидные плюшки планирования»", "t": "Планирование снижает когнитивную нагрузку! А планирования у меня не было… Теперь я точно понимаю причину своей перегрузки: я все держал в голове."}]}, {"n": "Галина Щ.", "g": ["S"], "i": [{"l": "Модуль 1 · «Системы и инструменты»", "t": "Наконец я поняла, почему много раз начинала планировать, но каждый раз все быстро рушилось: не нашла для себя подходящую систему и не понимала разницу между системой и инструментами."}]}, {"n": "Дарья", "g": ["V"], "i": [{"l": "Модуль 2 · «Что если я не знаю чего на самом деле хочу?»", "t": "Мне здесь была очень важна мысль о том, что прошлое не статично, в контексте нарративной идентичности. Ощущаю в ней опору, чтобы справиться с личными вопросами, на которые уходит ценная энергия. Спасибо вам за это."}]}, {"n": "Андрей П.", "g": ["S", "V"], "i": [{"l": "Модуль 1 · «Основные проблемы»", "t": "У меня не было никаких планов. Осознал это только на тренинге. Максимум — план на ближайший месяц на отпуск, да и то в последние дни. Все по течению. (…) Настрой боевой: планирование — обязательная, необходимая часть жизни."}, {"l": "Модуль 2 · «Что если я не знаю чего на самом деле хочу?»", "t": "Очень верно для меня: «я точно не знаю, что я хочу, но не хочу так, как сейчас»."}]}, {"n": "Анна Ю.", "g": ["O"], "i": [{"l": "Модуль 1 · «Зачем вообще что-то планировать?»", "t": "Очень интересное начало, спасибо! Про кибернетическую модель было очень круто: если из нее исходить, возникает настрой «это не диагноз, с этим даже можно работать» :)"}, {"l": "Модуль 4 · «Жизнь нелинейна»", "t": "Возможно, один из центральных уроков всего этого марафона. Спасибо."}]}, {"n": "Андрей К.", "g": ["T"], "i": [{"l": "Модуль 1 · «Что такое планирование»", "t": "Когда я в порывах устраиваю себе тайм-менеджмент, чтобы больше успевать, я действительно больше успеваю, причем именно того, что хочу. И тревожность от этого снижается. Но при этом расходуется столько энергии, что к концу дня я падаю на диван без сил. А это не совсем то, как я хочу жить."}]}, {"n": "Виолетта", "g": ["V", "O"], "i": [{"l": "Модуль 1 · «Зачем вообще что-то планировать?»", "t": "Очень крутой урок, многое уже объясняет."}, {"l": "Модуль 1 · «Почему планирования нельзя избежать»", "t": "Промурашило от финальной мысли, это сильно! Благодарю за первый модуль, с нетерпением жду следующих!"}, {"l": "Модуль 3 · «Теория базовых ценностей Шварца»", "t": "Отличный урок, ценная информация!"}]}, {"n": "Татьяна З.", "g": ["S", "O"], "i": [{"l": "Модуль 1 · «Зачем вообще что-то планировать?»", "t": "Прослушала два раза. Конспектировала."}, {"l": "Модуль 1 · «Основные проблемы»", "t": "О боже! У меня план ради плана."}]}, {"n": "Соня", "g": ["S"], "i": [{"l": "Модуль 1 · «Системы и инструменты»", "t": "Я тот самый перфекционист, который планировал сначала в Notion, потом перешла на Obsidian :) Виталий, как всегда, в точку."}]}, {"n": "Алексей", "g": ["O"], "i": [{"l": "Модуль 1 · «Зачем вообще что-то планировать?»", "t": "Спасибо большое за то, что вы делаете!"}]}, {"n": "Евгений А.", "g": ["S"], "i": [{"l": "Модуль 1 · «Основные проблемы»", "t": "У меня фулл-хаус, почти все пункты собрал так или иначе :)"}]}, {"n": "Гульмира", "g": ["T", "O"], "i": [{"l": "Модуль 1 · «Зачем вообще что-то планировать?»", "t": "Планирую еще послушать. Но уже поняла свою проблему, когда сказали про фрейминг. Именно это сейчас актуально больше всего."}, {"l": "Модуль 1 · «Что такое планирование»", "t": "Намереваюсь ставить цели, планировать. А потом боюсь и не делаю: а вдруг не получится. Лучше сделать как получится, без плана — зато ругать себя не нужно, что не получилось :)"}]}, {"n": "Евгений В.", "g": ["V", "T"], "i": [{"l": "Модуль 2 · «Что делать когда заканчивается энтузиазм?»", "t": "Накидаться кофе под спадающий энтузиазм, а потом сидеть со скрипящими зубами и тревожиться внутри прокрастинации — это про мой привычный паттерн."}, {"l": "Модуль 3 · «Что такое система ценностей»", "t": "Так вот оно что: терминальные ценности — это «внутренние», инструментальные — «внешние». И для реализации терминальной можно попробовать несколько инструментальных: не достигается дисциплиной — возьмем креативом."}]}, {"n": "Мария Ч.", "g": ["O"], "i": [{"l": "Модуль 1 · «Зачем вообще что-то планировать?»", "t": "Спасибо большое, действительно очень многое объясняет."}]}, {"n": "Константин Г.", "g": ["S"], "i": [{"l": "Модуль 1 · «Системы и инструменты»", "t": "Очень верное замечание про перескакивание с одного инструмента планирования на другой. Мой случай."}]}, {"n": "Анна Ж.", "g": ["V"], "i": [{"l": "Модуль 5 · «Как из глобального плана сделать локальные задачи»", "t": "Спасибо! Слова про ассертивность — «не трогайте меня никто» — мой большой инсайт, спасибо огромное!"}]}, {"n": "Александр П.", "g": ["O"], "i": [{"l": "Модуль 1 · «Типология систем управления временем»", "t": "Походу, я последний смотрю, замыкающий получается :) Виталий, вы хороший человек!"}]}, {"n": "Руслан", "g": ["T"], "i": [{"l": "Модуль 2 · «Что такое призвание и почему его так сложно найти?»", "t": "Главное помнить и про предыдущий урок о ярлыках: призвание и особенности темперамента — не приговор. Мы можем меняться."}]}, {"n": "Коринна", "g": ["V"], "i": [{"l": "Модуль 3 · «Что такое система ценностей»", "t": "Великолепный материал, слушаю с огромным удовольствием!"}]}];

// Only expose confirmed checkout pages. Set each stage to true after its XL page and offer
// have been verified. Checkout expiry itself is enforced in XL, never by this browser flag.
const SALES_PAUSED = false; // Owner approved the pilot after confirming the iPhone fix.
const SALES_GO_LIVE = Date.parse('2026-12-01T15:00:00+05:00');
const SALES_CLOSE = Date.parse('2027-01-10T23:00:00+05:00');
const CHECKOUT_READY = { world: [true, true, true], ru: [true, true, true] };
const CHECKOUT_SLUGS = {
  world: {
    course: ['/plan-2027-pay-course-world-1', '/plan-2027-pay-course-world-2', '/plan-2027-pay-course-world-3'],
    workshop: ['/plan-2027-pay-workshop-world-1', '/plan-2027-pay-workshop-world-2', '/plan-2027-pay-workshop-world-3'],
  },
  ru: {
    course: ['/plan-2027-pay-course-ru-1', '/plan-2027-pay-course-ru-2', '/plan-2027-pay-course-ru-3'],
    workshop: ['/plan-2027-pay-workshop-ru-1', '/plan-2027-pay-workshop-ru-2', '/plan-2027-pay-workshop-ru-3'],
  },
};
const AP_MARKETING_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
function withCampaign(path, query = typeof location === 'undefined' ? '' : location.search) {
  if (!path || !/^\/plan-2027-(?:pay-|urok)/.test(path)) return path;
  const incoming = new URLSearchParams(query);
  const attrs = new URLSearchParams();
  for (const key of AP_MARKETING_KEYS) {
    const value = incoming.get(key);
    if (value && value.length <= 120 && /^[\p{L}\p{N}_. +\-]+$/u.test(value)) attrs.set(key, value);
  }
  const encoded = attrs.toString();
  return encoded ? path + '?' + encoded : path;
}
const LESSON_REGISTRATION = "/plan-2027-urok";
const RU_INVOICE_KZT = { course: [11564, 24326, 50238], workshop: [43663, 56039, 81177] };
const CHECKOUT_STAGES = ['2026-12-18T00:00:00+03:00', '2027-01-01T00:00:00+03:00'].map(value => Date.parse(value));
function stageAt(now) { return now < CHECKOUT_STAGES[0] ? 0 : now < CHECKOUT_STAGES[1] ? 1 : 2; }
function checkoutAt(now, tier, region) {
  const stage = stageAt(now);
  if (SALES_PAUSED || now < SALES_GO_LIVE || now >= SALES_CLOSE || !CHECKOUT_READY[region][stage]) return null;
  return withCampaign(CHECKOUT_SLUGS[region][tier][stage]);
}
const checkoutBinds = { 2: ['course', 'world'], 3: ['course', 'ru'], 5: ['workshop', 'world'], 6: ['workshop', 'ru'] };
function clockAt(now, props) {
  const pad = (n) => String(n).padStart(2, '0');
  const plural = (n, forms) => {
    const a = n % 10, b = n % 100;
    return forms[a === 1 && b !== 11 ? 0 : a >= 2 && a <= 4 && (b < 10 || b >= 20) ? 1 : 2];
  };
  const stage = stageAt(now);
  const start = Date.parse(props.startDate ?? '2027-01-04T00:00:00+03:00');
  const end = stage < 2 ? CHECKOUT_STAGES[stage] : start;
  const total = Math.max(0, Math.floor((end - now) / 1000));
  const d = Math.floor(total / 86400), h = Math.floor(total / 3600) % 24;
  const m = Math.floor(total / 60) % 60, s = total % 60;
  const day = plural(d, ['день', 'дня', 'дней']);
  return {
    stage,
    showCountdown: (props.showCountdown ?? true) && (stage < 2 || now < start),
    stageLabel: stage < 2 ? 'Цена вырастет ' + (stage === 0 ? '18 декабря' : '1 января') + '. До повышения:' : '',
    stageLeft: (d > 0 ? d + ' ' + day + ' ' : '') + pad(h) + ':' + pad(m) + ':' + pad(s),
    countdownLabel: stage < 2 ? 'До повышения цены' : 'До старта потока',
    countdown: [
      { v: d, l: day },
      { v: pad(h), l: plural(h, ['час', 'часа', 'часов']) },
      { v: pad(m), l: plural(m, ['минута', 'минуты', 'минут']) },
      { v: pad(s), l: plural(s, ['секунда', 'секунды', 'секунд']) }
    ]
  };
}

class Component extends DCLogic {
  state = { rvFilter: 'all', rvLimit: 12, rvOpen: {}, cur: Component.detectCur(), paymentRegion: Component.detectPaymentRegion() };
  static timeZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; }
  }
  static detectCur(tz = Component.timeZone()) {
    return ['Asia/Almaty', 'Asia/Qostanay', 'Asia/Aqtobe', 'Asia/Aqtau', 'Asia/Atyrau', 'Asia/Oral', 'Asia/Qyzylorda', 'Asia/Bishkek', 'Asia/Tashkent', 'Asia/Samarkand'].includes(tz) ? 'kzt' : 'rub';
  }
  // Only a presentation hint: both checkout routes always remain available.
  static detectPaymentRegion(tz = Component.timeZone()) {
    const ru = new Set(['Europe/Kaliningrad', 'Europe/Moscow', 'Europe/Kirov', 'Europe/Astrakhan', 'Europe/Volgograd', 'Europe/Samara', 'Europe/Saratov', 'Europe/Ulyanovsk', 'Asia/Yekaterinburg', 'Asia/Omsk', 'Asia/Novosibirsk', 'Asia/Barnaul', 'Asia/Tomsk', 'Asia/Novokuznetsk', 'Asia/Krasnoyarsk', 'Asia/Irkutsk', 'Asia/Chita', 'Asia/Yakutsk', 'Asia/Khandyga', 'Asia/Vladivostok', 'Asia/Ust-Nera', 'Asia/Magadan', 'Asia/Sakhalin', 'Asia/Srednekolymsk', 'Asia/Kamchatka', 'Asia/Anadyr', 'W-SU']);
    if (ru.has(tz)) return 'ru';
    if (/^(?:Africa|America|Antarctica|Asia|Atlantic|Australia|Europe|Indian|Pacific)\//.test(tz) && !['Europe/Simferopol', 'Atlantic/Jan_Mayen'].includes(tz)) return 'world';
    return null;
  }
  componentDidMount() {
    this.t = setInterval(this.__tick, 1000);
    // Спокойное появление блоков при прокрутке, один раз. Без JS и при отключенных анимациях все видно сразу
    try {
      const root = __doc.documentElement;
      if (!('IntersectionObserver' in window)) return;
      root.classList.add('ap-js');
      this.io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('ap-in'); this.io.unobserve(e.target); } }), { threshold: .12, rootMargin: '0px 0px -40px 0px' });
      const watch = () => __doc.querySelectorAll('[data-reveal]:not(.ap-in),[data-stagger]:not(.ap-in)').forEach(el => this.io.observe(el));
      watch(); this.w = setTimeout(watch, 800);
    } catch (e) {}
    // Стрелка компаса слегка покачивается при прокрутке и плавно возвращается
    try {
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        let ang = 0, vel = 0, lastY = window.scrollY, raf = 0;
        const step = () => {
          const g = __doc.querySelector('.ap-needle-wob');
          vel += -ang * 0.05; vel *= 0.9; ang += vel;
          ang = Math.max(-22, Math.min(22, ang));
          if (Math.abs(ang) < 0.05 && Math.abs(vel) < 0.05) { ang = 0; vel = 0; raf = 0; if (g) g.removeAttribute('transform'); return; }
          if (g) g.setAttribute('transform', 'rotate(' + ang.toFixed(2) + ' 320 204)');
          raf = requestAnimationFrame(step);
        };
        this.onScroll = () => {
          const y = window.scrollY, d = y - lastY; lastY = y;
          if (y > window.innerHeight * 1.5) return;
          vel += Math.max(-3, Math.min(3, d * 0.06));
          if (!raf) raf = requestAnimationFrame(step);
        };
        window.addEventListener('scroll', this.onScroll, { passive: true });
      }
    } catch (e) {}
    // График года: линии идут вместе с прокруткой, подписи появляются, когда линия до них дошла
    try {
      const charts = () => __doc.querySelectorAll('svg.ap-prog');
      const fitPills = () => charts().forEach(sv => sv.querySelectorAll('.ap-pill').forEach(g => { const t = g.querySelector('text'), r = g.querySelector('rect'); if (!t || !r) return; const b = t.getBBox(), pad = b.height * 0.75; r.setAttribute('x', b.x - pad); r.setAttribute('width', b.width + pad * 2); }));
      (__doc.fonts && __doc.fonts.ready ? __doc.fonts.ready : Promise.resolve()).then(fitPills);
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        let pend = 0;
        const upd = () => {
          pend = 0; const vh = window.innerHeight;
          charts().forEach(sv => {
            const r = sv.getBoundingClientRect(); if (!r.height) return;
            const p = Math.max(0, Math.min(1, (vh * 0.92 - r.top) / (vh * 0.62)));
            const cr = sv.querySelector('.ap-prog-rect'); const x0 = +cr.dataset.x0, x1 = +cr.dataset.x1;
            cr.setAttribute('width', (x0 + (x1 - x0) * p).toFixed(1));
            sv.querySelectorAll('.ap-pill').forEach(g => g.classList.toggle('ap-off', p < +g.dataset.at));
          });
        };
        this.onProg = () => { if (!pend) pend = requestAnimationFrame(upd); };
        window.addEventListener('scroll', this.onProg, { passive: true });
        window.addEventListener('resize', this.onProg);
        upd();
      }
    } catch (e) {}
  }
  componentWillUnmount() { if (this.onProg) { window.removeEventListener('scroll', this.onProg); window.removeEventListener('resize', this.onProg); } if (this.onScroll) window.removeEventListener('scroll', this.onScroll); clearInterval(this.t); clearTimeout(this.w); if (this.io) this.io.disconnect(); }
  renderVals() {
    const now = Date.now();
    const clock = clockAt(now, this.props);
    const { stage } = clock;
    // Цены по этапам: ранняя, предновогодняя, полная
    const PRICES = {
      rub: { course: [2990, 6290, 12990], ws: [11290, 14490, 20990], sym: '₽' },
      kzt: { course: [16490, 33990, 69990], ws: [60990, 78990, 113990], sym: '₸' }
    };
    const cur = this.props.currency && this.props.currency !== 'auto' && !this.state.curPicked ? this.props.currency : this.state.cur;
    const prices = PRICES[cur];
    const money = n => (cur === 'rub' ? '≈\u00a0' : '') + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + '\u00a0' + prices.sym;
    const curBtns = (onBg, onFg, offFg) => [['rub', '₽ Рубли'], ['kzt', '₸ Тенге']].map(([id, label]) => ({
      label, on: id === cur ? 'true' : 'false',
      style: 'padding:7px 14px;border:0;border-radius:999px;font:inherit;font-size:14px;font-weight:600;cursor:pointer;transition:background .2s,color .2s;' + (id === cur ? 'background:' + onBg + ';color:' + onFg : 'background:transparent;color:' + offFg),
      pick: () => this.setState({ cur: id, curPicked: true })
    }));
    const curLight = curBtns('#0E0E0E', '#fff', '#4A4A4A'), curDark = curBtns('#FF9E59', '#0E0E0E', '#cfcfcf');
    const payBase = 'padding:16px 24px;border-radius:14px;text-align:center;font-size:16px;font-weight:600;text-decoration:none;transition:background .2s ease,box-shadow .2s ease;';
    const payMain = payBase + 'order:0;background:#FF9E59;color:#0E0E0E;box-shadow:none;';
    const payAlt = payBase + 'order:1;background:transparent;color:#0E0E0E;box-shadow:inset 0 0 0 1.5px rgba(14,14,14,.55);';
    const payNeutral = payBase + 'order:0;background:transparent;color:#0E0E0E;box-shadow:inset 0 0 0 1.5px rgba(14,14,14,.55);';
    const paymentRegion = this.state.paymentRegion;
    const isRub = cur === 'rub';
    const steps = [
      { name: 'Ранняя цена', period: 'до 17 декабря', short: 'до 17 декабря' },
      { name: 'Предновогодняя', period: '18–31 декабря', short: '18–31 декабря' },
      { name: 'Полная цена', period: 'с 1 января', short: 'с 1 января' }
    ];
    const themes = {
      light: { cur: 'rgba(255,158,89,.22)', accent: '#E07A2E', past: '#6b6b6b', line: '#cfcfcf', badgeBg: '#0E0E0E', badgeFg: '#D4F5B1' },
      dark: { cur: 'rgba(255,158,89,.16)', accent: '#FF9E59', past: '#9a9a9a', line: '#555', badgeBg: '#FF9E59', badgeFg: '#0E0E0E' },
      orange: { cur: 'rgba(14,14,14,.10)', accent: '#0E0E0E', past: 'rgba(14,14,14,.62)', line: 'rgba(14,14,14,.35)', badgeBg: '#0E0E0E', badgeFg: '#fff' }
    };
    const pct = (v, full) => '−' + Math.round((1 - v / full) * 100) + '%';
    const tariff = (k, th) => {
      const t = themes[th], P = prices[k], full = P[2];
      return {
        price: money(P[stage]),
        off: stage < 2 ? pct(P[stage], full) : '',
        full: money(full),
        badgeStyle: 'padding:3px 8px;border-radius:999px;font-weight:600;font-size:13px;background:' + t.badgeBg + ';color:' + t.badgeFg,
        next: stage === 0 ? 'С 18 декабря — ' + money(P[1]) + ', с 1 января — ' + money(P[2]) : stage === 1 ? 'С 1 января — ' + money(P[2]) : ''
      };
    };
    const timeline = steps.map((st, i) => {
      const cur = i === stage, past = i < stage;
      return {
        period: st.period, cur,
        price: money(prices.course[i]),
        lineStyle: 'position:absolute;left:0;right:0;top:7px;height:2px;background:' + (past ? '#555' : '#333'),
        dotStyle: 'position:relative;border-radius:50%;box-sizing:border-box;' + (cur
          ? 'width:16px;height:16px;background:#FF9E59;box-shadow:0 0 0 5px rgba(255,158,89,.22)'
          : past ? 'width:10px;height:10px;margin-left:3px;background:#555'
          : 'width:12px;height:12px;margin-left:2px;background:#0E0E0E;border:2px solid #9a9a9a'),
        priceStyle: 'font-family:Unbounded,sans-serif;line-height:1;font-variant-numeric:tabular-nums;' + (cur
          ? 'font-weight:800;font-size:clamp(17px,3.2vw,40px);color:#FF9E59'
          : 'font-weight:700;font-size:clamp(14px,2.2vw,26px);' + (past ? 'color:#777;text-decoration:line-through' : 'color:#fff'))
      };
    });
    // Стена отзывов: фильтр по теме, «Показать еще», «Читать полностью»
    const rvTags = [['all', 'Все'], ['S', 'Системы и инструменты'], ['V', 'Ценности и цели'], ['T', 'Тревога и прокрастинация'], ['O', 'О курсе в целом']];
    const rvF = this.state.rvFilter, rvLimit = this.state.rvLimit, rvOpen = this.state.rvOpen;
    const rvList = REVIEWS.filter(r => rvF === 'all' || r.g.indexOf(rvF) >= 0);
    const reviewFilters = rvTags.map(([id, label]) => {
      const on = id === rvF;
      return {
        label, count: id === 'all' ? REVIEWS.length : REVIEWS.filter(r => r.g.indexOf(id) >= 0).length,
        style: 'padding:10px 16px;border:0;border-radius:999px;font:inherit;font-size:14px;cursor:pointer;transition:background .2s,color .2s;' + (on ? 'background:#0E0E0E;color:#fff' : 'background:#F4F4F2;color:#0E0E0E'),
        countStyle: 'margin-left:4px;font-size:13px;color:' + (on ? '#cfcfcf' : '#6b6b6b'),
        pick: () => this.setState({ rvFilter: id, rvLimit: 12 })
      };
    });
    const reviewCards = rvList.slice(0, rvLimit).map(r => {
      const len = r.i.reduce((a, x) => a + x.t.length, 0);
      const long = len > 420, open = !!rvOpen[r.n];
      return {
        name: r.n, long,
        items: r.i.map(x => ({ lesson: x.l, hasLesson: !!x.l, text: x.t })),
        bodyStyle: 'display:flex;flex-direction:column;gap:14px' + (long && !open ? ';max-height:240px;overflow:hidden;-webkit-mask-image:linear-gradient(#000 65%,transparent);mask-image:linear-gradient(#000 65%,transparent)' : ''),
        toggleLabel: open ? 'Свернуть' : 'Читать полностью',
        toggle: () => this.setState({ rvOpen: Object.assign({}, this.state.rvOpen, { [r.n]: !open }) })
      };
    });
    const rvRest = Math.max(0, rvList.length - rvLimit);
    const ruReady = !!checkoutAt(now, 'course', 'ru');
    const worldReady = !!checkoutAt(now, 'course', 'world');
    const checkoutLinks = {};
    const invoiceText = (tier) => {
      const amount = RU_INVOICE_KZT[tier][stage];
      return amount == null ? '' : 'Счет при оплате из России: ' + String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + '\u00a0₸';
    };
    for (const [key, tier, region] of [['courseWorld','course','world'],['courseRu','course','ru'],['workshopWorld','workshop','world'],['workshopRu','workshop','ru']]) {
      const url = checkoutAt(now, tier, region);
      checkoutLinks[key + 'Url'] = url ?? '#';
      checkoutLinks[key + 'Style'] = url ? (!ruReady || !worldReady || region === paymentRegion ? payMain : paymentRegion ? payAlt : payNeutral) : 'display:none!important';
    }
    return {
      ...checkoutLinks,
      ruReady, isRub, salesClosed: now >= SALES_CLOSE,
      courseRuInvoice: invoiceText('course'), workshopRuInvoice: invoiceText('workshop'),
      lessonUrl: withCampaign(LESSON_REGISTRATION) ?? '#',
      curLight, curDark,
      reviewFilters, reviewCards,
      reviewsMore: rvRest > 0,
      reviewsMoreLabel: 'Показать еще ' + Math.min(12, rvRest),
      showMoreReviews: () => this.setState({ rvLimit: this.state.rvLimit + 12 }),
      ...clock, worldReady,
      openFirst: this.props.openFirstModule ?? true,
      discount: stage < 2,
      course: tariff('course', 'light'), ws: tariff('ws', 'dark'),
      timeline,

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
  if (LESSON_REGISTRATION) wrap.classList.add('ap-lesson-ready');
  // Recheck immediately at a pricing boundary, before ordinary click navigation.
  root.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[data-bind]');
    if (!a) return;
    const target = checkoutBinds[a.dataset.bind];
    if (!target) return;
    const liveURL = checkoutAt(Date.now(), ...target);
    if (!liveURL) { e.preventDefault(); return; }
    if (a.getAttribute('href') !== liveURL) a.setAttribute('href', liveURL);
  }, true);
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
  // On touch/narrow screens keep earlier answers expanded so a lower tap never collapses content above it.
  if (matchMedia('(max-width: 767px), (hover: none) and (pointer: coarse)').matches) {
    root.querySelectorAll('details[name="program-modules"], details[name="faq"]').forEach((details) => {
      details.setAttribute('data-ap-detail-group', details.getAttribute('name'));
      details.removeAttribute('name');
    });
  }
  const tariffSection = root.getElementById('tariffs');
  if (tariffSection) {
    const message = document.createElement('p');
    message.id = 'ap-sales-closed';
    message.hidden = Date.now() < SALES_CLOSE;
    message.style.cssText = 'max-width:48rem;margin:0 auto 20px;padding:14px 18px;background:#f3f0ea;border-radius:12px;font-size:17px;line-height:1.4;font-weight:600;text-align:center';
    message.textContent = 'Запись на январский поток закрыта.';
    tariffSection.prepend(message);
  }
  const mounted = mount(root, wrap, Component, SPEC);
  // On a campaign deep link, queue a single scroll into the shadow tree.
  const initialHash = window.location.hash;
  if (/^#[a-z0-9-]+$/i.test(initialHash)) {
    let interacted = false;
    const stop = () => { interacted = true; };
    const gestures = ['pointerdown', 'touchstart', 'wheel', 'keydown'];
    gestures.forEach((type) => window.addEventListener(type, stop, { once: true, passive: true }));
    const go = () => {
      gestures.forEach((type) => window.removeEventListener(type, stop));
      const element = root.getElementById(initialHash.slice(1));
      if (!interacted && element && window.location.hash === initialHash) element.scrollIntoView({ behavior: 'instant' });
    };
    ready.then(() => requestAnimationFrame(go), () => requestAnimationFrame(go));
  }
  return mounted;
}
