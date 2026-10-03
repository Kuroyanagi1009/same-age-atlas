// 同い年の星図 — プロトタイプ
const MAX_AGE = 100;          // 選べる年齢の上限
const AXIS_MAX = MAX_AGE + 1; // 横軸の右端（100歳の帯 [100, 101) まで描く）
const THUMB = 22;             // スライダーのつまみの幅（style.css と合わせる）
const DEFAULT_AGE = 30;       // 初めて開いたときの年齢
const AHEAD_YEARS = 15;       // 「この先に花開く人」は最長この年数先まで
const HEADLINE_WINDOWS = [3, 5, 10, AHEAD_YEARS]; // 見出しの「この先」は近い順にこの年数以内から探す
const V = 17;                  // データのキャッシュよけ
const state = {
  people: [], byId: new Map(), pv: { ja: {}, en: {} },
  // view: 表示中の年齢（ドラッグ中も動く） / myAge: 確定した年齢（離したとき。見出しはこちらで作る）
  myAge: DEFAULT_AGE, view: DEFAULT_AGE, field: "all", hover: null, dragging: false,
};
const $ = (id) => document.getElementById(id);
// 動きの有無：OS で「視差効果を減らす」が選ばれていれば動かさない。テスト（Node）では requestAnimationFrame がないので即時に描く
const reduceMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const canAnimate = typeof requestAnimationFrame === "function" && !reduceMotion;
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
// 動きを今見せられるか（タブが裏にあると requestAnimationFrame が止まるので、そのときは動きの終わりの姿で描く）
const animOn = () => canAnimate && !document.hidden;
const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);

// 出来事の種類 → 転機（道が変わった）か開花（成果が認められた）か。featured.json の "kind" で個別に上書きできる
const KIND_OF_TYPE = { turning: "turning", founding: "turning", debut: "bloom", breakthrough: "bloom", masterpiece: "bloom", award: "bloom" };
const COLOR = { died: "143,180,255", turning: "127,224,196", bloom: "243,201,105" };

// ---------- 日付と年齢 ----------
// "1811-10-25" / "1829-04" / "1761" / "-0355-07-20" を {y, m, d, prec}（prec: 9=年 10=月 11=日）に
function parseDate(s) {
  const m = /^(-?\d+)(?:-(\d\d))?(?:-(\d\d))?/.exec(s);
  if (!m) return null;
  return { y: +m[1], m: m[2] ? +m[2] : 0, d: m[3] ? +m[3] : 0, prec: m[3] ? 11 : m[2] ? 10 : 9 };
}
// a から b までの満年齢（小数つき）。b は日まで確定している前提
function ageBetween(a, b) {
  let years = b.y - a.y;
  if (b.m < a.m || (b.m === a.m && b.d < a.d)) years--;
  const last = { y: a.y + years, m: a.m, d: a.d };
  const days = (utc(b) - utc(last)) / 864e5;
  return years + Math.max(0, Math.min(0.999, days / 365.25));
}
function utc(p) {
  const dt = new Date(Date.UTC(2000, (p.m || 1) - 1, p.d || 1));
  dt.setUTCFullYear(p.y);
  return dt.getTime();
}
function today() {
  const n = new Date();
  return { y: n.getFullYear(), m: n.getMonth() + 1, d: n.getDate(), prec: 11 };
}
// 日付の精度に応じた「最も早い日」「最も遅い日」
function earliest(p) { return { y: p.y, m: p.m || 1, d: p.d || 1 }; }
function latest(p) { return { y: p.y, m: p.m || 12, d: p.d || new Date(Date.UTC(2001, p.m || 12, 0)).getUTCDate() }; }
function fullAge(b, w) { return w.y - b.y - ((w.m < b.m || (w.m === b.m && w.d < b.d)) ? 1 : 0); }
// 生年・出来事の日付のどちらかが年・月までしか分からなくても、ありうる満年齢の範囲 [lo, hi] を返す
function ageRange(born, when) {
  return [fullAge(latest(born), earliest(when)), fullAge(earliest(born), latest(when))];
}

// ---------- データ ----------
function makePerson(p) {
  const born = parseDate(p.born);
  const died = p.died ? parseDate(p.died) : null;
  const person = {
    id: p.id, featured: !!p.featured, name: { ja: p.ja, en: p.en }, field: p.field,
    born, died, sl: p.sl || 0,
    deathAge: null, deathLo: null, deathHi: null,
    desc: { ja: p.desc_ja || "", en: p.desc_en || "" },
    wiki: p.wiki || {},
    img: p.img || "",
    events: [],
  };
  // 星の位置（決定的な擬似乱数）
  let h = 0;
  for (const c of p.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const rand = () => ((h = (h * 1103515245 + 12345) >>> 0) / 4294967296);
  person.y1 = rand();
  person.y2 = rand();
  if (died) {
    // 没年齢：日まで分かれば小数つき、年・月までなら幅（「51〜52歳で没」）
    [person.deathLo, person.deathHi] = ageRange(born, died);
    person.deathAge = born.prec === 11 && died.prec === 11
      ? ageBetween(born, died) : person.deathLo + rand() * (person.deathHi - person.deathLo + 1);
  }
  for (const e of p.milestones || []) {
    const d = parseDate(e.date);
    const [lo, hi] = e.age != null ? [e.age, e.age] : ageRange(born, d);
    if (lo < 0 || lo > 110) continue;
    // 亡くなった日以降の出来事は扱わない
    if (died && utc(d) >= utc(died) && e.age == null) continue;
    // 星図上の位置：日付が確定していればその年齢、年・月までなら幅の中に散らす（整数年齢に縦一列に並ばないように）
    const age = d.prec === 11 && e.age == null ? ageBetween(born, d) : lo + rand() * (hi - lo + 1);
    person.events.push({
      lo, hi, age, type: e.type, kind: e.kind || KIND_OF_TYPE[e.type] || "bloom",
      text: { ja: e.ja, en: e.en }, year: d.y,
    });
  }
  person.events.sort((a, b) => a.age - b.age);
  person.key = `|${normalize(p.ja)}|${normalize(p.en)}`;
  return person;
}

function starEventText(e) {
  if (e.type === "founding") {
    return { ja: I18N.ja.ev_founding.replace("{x}", e.ja), en: I18N.en.ev_founding.replace("{x}", e.en) };
  }
  if (e.en === "Olympic gold medal") return { ja: "オリンピックで金メダル", en: "Wins Olympic gold" };
  return { ja: I18N.ja.ev_award.replace("{x}", e.ja), en: I18N.en.ev_award.replace("{x}", e.en) };
}
// 精度が年・月までなら、その精度の日付文字列にする（年齢を幅で出すため）
function datePrec(date, p) {
  if (p >= 11) return date;
  const neg = date.startsWith("-");
  const parts = date.replace(/^-/, "").split("-");
  return (neg ? "-" : "") + (p === 10 ? `${parts[0]}-${parts[1]}` : parts[0]);
}

function addPeople(list) {
  for (const p of list) {
    p._i = state.people.length; // 並び順（同点のときの順を総当たりと揃えるため）
    state.people.push(p);
    state.byId.set(p.id, p);
  }
}

async function getJSON(path) {
  const r = await fetch(`${path}?v=${V}`);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}

async function loadData() {
  const [featured, fame] = await Promise.all([getJSON("data/featured.json"), getJSON("data/fame.json").catch(() => null)]);
  if (fame) state.pv = fame.pv;
  const meta = (fame && fame.featured) || {};
  addPeople(featured.map((p) => makePerson({
    ...p, featured: true, wiki: { en: p.wiki, ja: meta[p.id]?.tja || "" }, img: meta[p.id]?.img || "",
  })));
  const knownQ = new Set(Object.values(meta).map((m) => m.q));
  const knownTitles = new Set(featured.map((p) => p.wiki));
  render();
  if (typeof maybeStartTour === "function") maybeStartTour(); // 初回の使い方ガイド（tour.js）
  try {
    $("starCount").textContent = t("stars_loading");
    const stars = await getJSON("data/stars.json");
    addPeople(stars.filter((s) => !knownQ.has(s.q) && !knownTitles.has(s.ten)).map((s) => makePerson({
      id: s.q, en: s.en, ja: s.ja, born: datePrec(s.b, s.bp ?? 11), died: s.d && datePrec(s.d, s.dp ?? 11), field: s.f, sl: s.sl,
      desc_en: s.den, desc_ja: s.dja, wiki: { en: s.ten, ja: s.tja }, img: s.img,
      milestones: s.ev.map((e) => {
        const tx = starEventText(e);
        return { date: datePrec(e.date, e.p), type: e.type, kind: e.kind, ja: tx.ja, en: tx.en };
      }),
    })));
  } catch (e) {
    console.warn("stars.json not loaded", e);
  }
  render();
}

// ---------- 知名度 ----------
// 画面の言語の Wikipedia の直近60日の閲覧数。日本語なら日本での知名度で並ぶ
function views(p, lang = LANG) {
  const title = p.wiki[lang];
  return title ? state.pv[lang]?.[title] || 0 : 0;
}
// 並べ替え用の点数：閲覧数の対数。手で選んだ人は少しだけ上げる（物語があるので）
// 並べ替えで何度も呼ばれるので言語ごとに覚えておく（閲覧数は読み込み後は変わらない）
function score(p) {
  const c = p._score || (p._score = {});
  return c[LANG] ?? (c[LANG] = Math.log10(views(p) + 10) + (p.featured ? 0.3 : 0));
}
const byScore = (x, y) => score(y) - score(x);

// ---------- 入力 ----------
// 年齢は前回選んだものを覚えておく（初回は30歳）
// 年齢の決め方：URL の ?age= が最優先（人に送ったリンクで同じ年齢を開ける）→ 前回の年齢 → 30歳
function loadInputs() {
  const ok = (a) => Number.isInteger(a) && a >= 0 && a <= MAX_AGE;
  const fromUrl = parseInt(new URLSearchParams(location.search).get("age"), 10);
  if (ok(fromUrl)) { state.myAge = state.view = fromUrl; return; }
  try {
    const a = parseInt(localStorage.getItem("ga.age"), 10);
    if (ok(a)) state.myAge = state.view = a;
  } catch (e) {}
}
// アドレス欄の ?age= を今の年齢に合わせる（履歴は増やさない）
function syncUrl() {
  try {
    const u = new URL(location.href);
    u.searchParams.set("age", state.myAge);
    history.replaceState(null, "", u);
  } catch (e) {}
}

// ドラッグ中：欄と星図だけ動かす
// 1フレームに何度入力が来ても描き直しは1回（動きを見せられないとき＝テストなどではその場で描く）
let viewRaf = 0;
function setView(a) {
  const v = Math.max(0, Math.min(MAX_AGE, Math.floor(a)));
  if (v === state.view) return;
  state.view = v;
  if (!animOn()) { render(false); return; }
  if (!viewRaf) viewRaf = requestAnimationFrame(() => { viewRaf = 0; render(false); });
}
// 離したとき：その年齢で確定し、見出しも作り直す
function commitAge() {
  if (viewRaf) { cancelAnimationFrame(viewRaf); viewRaf = 0; }
  state.myAge = state.view;
  try { localStorage.setItem("ga.age", String(state.myAge)); } catch (e) {}
  syncUrl();
  render();
}

function bindInputs() {
  // input はつまみを動かしている間、change は離したとき（キーボード操作でも発生する）
  $("view").addEventListener("change", commitAge);
  $("view").addEventListener("input", () => setView(+$("view").value));
  $("lang").addEventListener("click", () => {
    LANG = LANG === "ja" ? "en" : "ja";
    try { localStorage.setItem("ga.lang", LANG); } catch (e) {}
    render();
  });
  let rz = 0;
  window.addEventListener("resize", () => {
    window.cancelAnimationFrame?.(rz);
    rz = (typeof requestAnimationFrame === "function" ? requestAnimationFrame : setTimeout)(buildCosmos);
  });

  // 星図の上をなぞる・クリックすると、その年齢に移る
  const sky = $("sky");
  const ageAt = (ev) => {
    const r = sky.getBoundingClientRect();
    return xToAge(ev.clientX - r.left, r.width);
  };
  // 押して離しただけ（動かしていない）のとき：マウスなら触れていた星の人物カードを開き、指なら近くの星の星座を見せる
  let down = null;
  sky.addEventListener("pointerdown", (ev) => {
    down = { x: ev.clientX, y: ev.clientY, hover: state.hover, type: ev.pointerType };
    state.dragging = true;
    if (state.hover) clearHover();
    sky.setPointerCapture(ev.pointerId);
    setView(ageAt(ev));
  });
  sky.addEventListener("pointermove", (ev) => {
    if (state.dragging) setView(ageAt(ev));
    else onSkyHover(ev);
  });
  const end = () => { if (state.dragging) { state.dragging = false; commitAge(); } };
  sky.addEventListener("pointerup", (ev) => {
    end();
    if (!down || Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 5) return;
    if (down.type === "mouse" && down.hover) openCard(down.hover.p.id);
    else if (down.type !== "mouse") onSkyHover(ev);
    down = null;
  });
  sky.addEventListener("pointercancel", end);
  sky.addEventListener("pointerleave", () => { if (!state.dragging) clearHover(); });

  // 名前をクリックすると人物カード
  document.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-person],[data-pid]");
    if (b) { ev.preventDefault(); openCard(b.dataset.person || b.dataset.pid); }
    const v = ev.target.closest("[data-age]");
    if (v) { closeCard(); setView(+v.dataset.age); commitAge(); $("sky").scrollIntoView({ behavior: "smooth", block: "center" }); }
  });
  $("cardClose").addEventListener("click", closeCard);
  $("card").addEventListener("click", (ev) => { if (ev.target === $("card")) closeCard(); });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") { closeCard(); $("hits").hidden = true; }
    // 人物カードを開いている間は、Tab でカードの外へ出ない
    if (ev.key === "Tab" && !$("card").hidden) {
      const f = [...$("card").querySelectorAll("button, a[href]")];
      const i = f.indexOf(document.activeElement);
      if (i < 0 || (ev.shiftKey && i === 0) || (!ev.shiftKey && i === f.length - 1)) {
        ev.preventDefault();
        f[ev.shiftKey ? f.length - 1 : 0]?.focus();
      }
    }
    // 見出しの名前（role=button）は Enter / Space でも開く
    if ((ev.key === "Enter" || ev.key === " ") && ev.target.classList?.contains("who")) { ev.preventDefault(); openCard(ev.target.dataset.person); }
  });
  bindSearch();
  $("share").addEventListener("click", share);
}

// ---------- 表示 ----------
const nm = (p) => p.name[LANG];
const visible = (p) => state.field === "all" || p.field === state.field;
const fmtAge = (a) => Math.floor(a);
const descOf = (p) => p.desc[LANG] || p.desc[LANG === "ja" ? "en" : "ja"];

// 没年齢が幅を持つ人（生没が年までしか分からない人）も含め、その年齢で亡くなった可能性があるか
function diedAt(p, A) { return p.deathLo != null && p.deathLo <= A && A <= p.deathHi; }
function deathLabel(p) { return p.deathLo === p.deathHi ? p.deathLo : (LANG === "ja" ? `${p.deathLo}〜${p.deathHi}` : `${p.deathLo}–${p.deathHi}`); }

function ageLabel(e) {
  return e.lo === e.hi ? t("at_age", { n: e.lo }) : t("age_range", { a: e.lo, b: e.hi });
}
function yearLabel(y) {
  if (y < 0) return LANG === "ja" ? `前${-y + 1}年` : `${-y + 1} BC`;
  return LANG === "ja" ? `${y}年` : `${y}`;
}
function wikiUrl(p) {
  if (LANG === "ja" && p.wiki.ja) return `https://ja.wikipedia.org/wiki/${encodeURIComponent(p.wiki.ja)}`;
  return p.wiki.en ? `https://en.wikipedia.org/wiki/${encodeURIComponent(p.wiki.en)}` : null;
}
// 長い文は切る。英語は語の途中で切らない
function short(s, n = 26) {
  if (s.length <= n) return s;
  let cut = s.slice(0, n - 1);
  if (/[a-z]/i.test(cut)) { const sp = cut.lastIndexOf(" "); if (sp > n * 0.6) cut = cut.slice(0, sp); }
  return cut.replace(/[\s,、;:]+$/, "") + "…";
}
// 説明文の最初の一文（長ければ切る）
function firstSentence(s, n) {
  const m = /^.+?(?:。|\.(?=\s|$))/.exec(s);
  return short(m && m[0].length >= 12 ? m[0] : s, n);
}
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]); }
function lifeSpan(p) {
  const y = (v) => (v < 0 ? (LANG === "ja" ? `前${-v + 1}` : `${-v + 1} BC`) : v);
  return `${y(p.born.y)}–${p.died ? y(p.died.y) : ""}`;
}
function kindBadge(kind) {
  return `<span class="badge ${kind}">${esc(t(`kinds.${kind}`))}</span>`;
}
function nameLink(p) {
  return `<a href="#" class="pname" data-person="${esc(p.id)}">${esc(nm(p))}</a>`;
}

function render(headline = true) {
  if (headline) renderStatic();
  $("view").value = state.view;
  $("view").setAttribute("aria-valuetext", LANG === "ja" ? `${state.view}歳` : `age ${state.view}`);
  $("peopleTitle").textContent = t("people_title", { a: state.view });
  if (headline) renderFacts();
  if (headline) renderHeadline();
  // ドラッグ中は、画面に入っていない欄・ライフバーは描かずに後回し（画面に入ったとき・離したときに描く）
  if (headline || onScreen.cols) renderColumns(!headline); else onScreen.colsDirty = true;
  layoutSlider();
  drawSky();
  if (headline || onScreen.bars) drawLifebars(headline); else onScreen.barsDirty = true;
  if (!$("card").hidden && state.cardId) openCard(state.cardId);
  if (typeof tourRefresh === "function") tourRefresh();
}

// 言語で変わる文言など、ドラッグ中は変わらない部分
function renderStatic() {
  document.documentElement.lang = LANG;
  document.title = `${t("title")} — ${LANG === "ja" ? I18N.en.title : I18N.ja.title}`;
  document.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = t(el.dataset.i18n)));
  document.querySelectorAll("[data-i18n-html]").forEach((el) => (el.innerHTML = t(el.dataset.i18nHtml)));
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => (el.placeholder = t(el.dataset.i18nPh)));
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => el.setAttribute("aria-label", t(el.dataset.i18nAria)));
  $("lang").textContent = LANG === "ja" ? "EN" : "日本語";
  $("help").title = t("help");
  $("help").setAttribute("aria-label", t("help"));
  $("view").setAttribute("aria-label", t("you_here"));
  const n = state.people.length;
  $("starCount").textContent = n > 200 ? t("stars_count", { n: n.toLocaleString() }) : "";
  $("heroCount").textContent = n > 200 ? t("hero_count", { n: n.toLocaleString() }) : "";
  renderChips();
}

// 「この星図について」の数字（全員の数・主役の数・転機と開花の数）
function renderFacts() {
  if (state.people.length < 200) return;
  let featured = 0, events = 0;
  for (const p of state.people) { if (p.featured) featured++; events += p.events.length; }
  const loc = LANG === "ja" ? "ja-JP" : "en-US";
  $("factPeople").textContent = state.people.length.toLocaleString(loc);
  $("factFeatured").textContent = featured.toLocaleString(loc);
  $("factEvents").textContent = events.toLocaleString(loc);
}

function renderChips() {
  const fields = ["all", "science", "arts", "literature", "business", "politics", "sports", "other"];
  $("fields").innerHTML = "";
  for (const f of fields) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = f === "all" ? t("all") : t(`fields.${f}`);
    b.className = state.field === f ? "on" : "";
    b.onclick = () => { state.field = f; render(); };
    $("fields").append(b);
  }
}

// 1人につき1件：条件に合う最初の出来事
function firstEvents(ppl, test) {
  const out = [];
  for (const p of ppl) {
    const e = p.events.find(test);
    if (e) out.push({ p, e });
  }
  return out;
}
// ---------- 年齢ごとの索引 ----------
// ドラッグのたびに全員を調べると重いので、年齢ごとの一覧を一度だけ作る（人数・分野が変わったら作り直す）。
// 結果は総当たり（firstEvents）と同じになるようにしてある（scripts/test_app.js で全年齢・全分野を照合）
let ageIdx = null;
function ageIndex() {
  const key = `${state.people.length}|${state.field}`;
  if (ageIdx?.key === key) return ageIdx;
  const mk = () => Array.from({ length: MAX_AGE + 1 }, () => []);
  const died = mk(), now = mk(), bloomLo = mk();
  for (const p of state.people) {
    if (!visible(p)) continue;
    if (p.deathLo != null) for (let a = Math.max(0, p.deathLo); a <= Math.min(MAX_AGE, p.deathHi); a++) died[a].push(p);
    p.events.forEach((e, i) => {
      // その年齢で最初の出来事だけ（1人1件）
      for (let a = Math.max(0, e.lo); a <= Math.min(MAX_AGE, e.hi); a++) if (now[a].at(-1)?.p !== p) now[a].push({ p, e });
      if (e.kind === "bloom" && e.lo >= 0 && e.lo <= MAX_AGE + AHEAD_YEARS) (bloomLo[e.lo] || (bloomLo[e.lo] = [])).push({ p, e, i });
    });
  }
  ageIdx = { key, died, now, bloomLo, memo: new Map() };
  return ageIdx;
}
const byPeopleOrder = (x, y) => x.p._i - y.p._i;
// その年齢の3つの一覧（知名度順）：没 / その年齢の出来事 / この先（AHEAD_YEARS 年以内）の開花
function listsAt(A) {
  const ix = ageIndex();
  const k = `${A}|${LANG}`;
  if (ix.memo.has(k)) return ix.memo.get(k);
  const died = [...ix.died[A]].sort(byScore);
  const now = [...ix.now[A]].sort((x, y) => byScore(x.p, y.p));
  const first = new Map(); // 1人につき、出来事の並びで最初の開花
  for (let lo = A + 1; lo <= A + AHEAD_YEARS; lo++) for (const c of ix.bloomLo[lo] || []) {
    const cur = first.get(c.p);
    if (!cur || c.i < cur.i) first.set(c.p, c);
  }
  const later = [...first.values()].sort(byPeopleOrder).map(({ p, e }) => ({ p, e })).sort((x, y) => byScore(x.p, y.p));
  const r = { died, now, later };
  ix.memo.set(k, r);
  return r;
}

const best = (arr, key = (x) => x) => arr.reduce((b, x) => (!b || score(key(x)) > score(key(b)) ? x : b), null);

// 見出し：同じ年齢で亡くなった人（青）／同じ年齢の転機（緑）／この先の開花（金）。色は下の欄・星図と揃える
function renderHeadline() {
  const A = state.myAge;
  countTo(A);
  $("bigUnit").textContent = LANG === "ja" ? "歳" : ` ${t("years")}`;

  const ppl = state.people.filter(visible);
  const li = [];
  state.headLines = []; // 共有の文面にも使う
  const line = (cls, text, p) => {
    state.headLines.push(text);
    const d = descOf(p);
    // 名前を押すと人物カード
    const who = esc(nm(p));
    const html = esc(text).replace(who, `<span class="who" role="button" tabindex="0" data-person="${esc(p.id)}">${who}</span>`);
    li.push(`<li class="${cls}">${html}${d ? `<span class="hd">${esc(firstSentence(d, LANG === "ja" ? 44 : 90))}</span>` : ""}</li>`);
  };
  // 満年齢どうしで比べる（28歳没と30歳なら「2年先」）
  const same = best(ppl.filter((p) => diedAt(p, A)));
  if (same) {
    line("died", t("died_same", { a: A, name: nm(same) }), same);
  } else {
    const before = best(ppl.filter((p) => p.deathHi != null && A - p.deathHi >= 1 && A - p.deathHi <= 5));
    if (before) line("died", t("died_before", { name: nm(before), d: deathLabel(before), n: A - before.deathHi }), before);
  }
  // 見出しで年齢を言うので、出来事の文頭の「30歳、」「30歳で」「At 30, 」は落とす
  // （「70歳を過ぎて」のように年齢が文の一部になっているものは残す）
  const what = (e) => short(e.text[LANG].replace(/^\d+歳(?:頃)?(?:[、,]|で、?)\s*|^At \d+,\s*/, ""), LANG === "ja" ? 38 : 64);
  const turn = best(firstEvents(ppl, (e) => e.kind === "turning" && e.lo <= A && A <= e.hi), (x) => x.p);
  if (turn) line("turning", t("turning_same", { a: A, name: nm(turn.p), what: what(turn.e) }), turn.p);
  // 同じ年齢での開花（7歳のアカデミー子役賞など、若い年齢の例を見出しにも出す）
  const bloom = best(firstEvents(ppl.filter((p) => p !== turn?.p), (e) => e.kind === "bloom" && e.lo <= A && A <= e.hi), (x) => x.p);
  if (bloom) line("bloom", t("bloom_same", { a: A, name: nm(bloom.p), what: what(bloom.e) }), bloom.p);
  // この先の開花：近い未来から探す（3年以内に誰かいればその中で最も有名な人。いなければ5年、10年、15年と広げる）
  const soon = firstEvents(ppl.filter((p) => p !== bloom?.p), (e) => e.kind === "bloom" && e.lo > A && e.lo <= A + AHEAD_YEARS);
  let next = null;
  for (const within of HEADLINE_WINDOWS) {
    next = best(soon.filter((x) => x.e.lo <= A + within), (x) => x.p);
    if (next) break;
  }
  if (next) line("bloom", t("bloom_next", { n: next.e.lo - A, b: next.e.lo, name: nm(next.p), what: what(next.e) }), next.p);
  const html = li.join("");
  // 同じ内容なら書き換えない（浮かび上がる動きを繰り返さないため）
  if ($("compare").innerHTML !== html) $("compare").innerHTML = html;
}

// 大きな年齢の数字：前の年齢から数えて変わる
let shownAge = null, countAnim = 0;
function countTo(A) {
  const el = $("bigAge");
  // 初めて表示するときは 0 から数え上げる
  const from = shownAge ?? (A > 0 ? 0 : null);
  shownAge = A;
  if (!animOn() || from == null || from === A) { el.textContent = A; return; }
  const t0 = now(), dur = Math.min(1100, 250 + Math.abs(A - from) * 14), id = ++countAnim;
  const step = () => {
    if (id !== countAnim) return;
    const k = easeOut((now() - t0) / dur);
    el.textContent = Math.round(from + (A - from) * k);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// transient=true はドラッグ中（写真は読み込まない。離したときに読む）
function renderColumns(transient = false) {
  const A = state.view;
  itemOpts.photos = !transient;

  const { died, now: atAge, later } = listsAt(A);
  $("colDied").innerHTML = listHTML(died, (p) => item(p, t("died_at", { n: deathLabel(p) }), null));

  $("colNow").innerHTML = listHTML(atAge, ({ p, e }) =>
    item(p, `${yearLabel(e.year)} · ${ageLabel(e)}`, e.text[LANG], null, e.kind));

  // この先に花開く人：開花（成果）だけ。知名度の高い10人を選び、年齢順に並べる
  // 遠すぎる未来（14歳に「30年後」など）は関連が薄いので AHEAD_YEARS 年以内に限る
  const ahead = later.slice(0, 10).sort((x, y) => (x.e.lo - y.e.lo) || byScore(x.p, y.p));
  $("colAhead").innerHTML = listHTML(ahead, ({ p, e }) =>
    item(p, `${yearLabel(e.year)} · ${ageLabel(e)}`, e.text[LANG], t("in_years", { n: e.lo - A })), 10, later.length - ahead.length);
}

function listHTML(arr, fn, limit = 10, extra = 0) {
  if (!arr.length) return `<li class="more">${t("none")}</li>`;
  itemOpts.lead = true;
  let h = arr.slice(0, limit).map((x) => { const r = fn(x); itemOpts.lead = false; return r; }).join("");
  const more = Math.max(0, arr.length - limit) + extra;
  if (more > 0) h += `<li class="more">${t("more", { n: more })}</li>`;
  return h;
}

// lead: 欄の1人目（肖像つき）／photos: 写真を読み込むか（ドラッグ中は読まない）
const itemOpts = { lead: false, photos: true };
function item(p, meta, text, when, kind) {
  const desc = descOf(p);
  const lead = itemOpts.lead;
  const body = `${when ? `<span class="when">${esc(when)}</span>` : ""}
    <div class="name">${p.featured ? '<span class="feat">✦</span>' : ""}${nameLink(p)}</div>
    <div class="meta">${esc(t(`fields.${p.field}`))} · ${lifeSpan(p)} · ${esc(meta)}</div>
    ${text ? `<div class="text">${kind ? kindBadge(kind) : ""}${esc(text)}</div>` : ""}
    ${desc ? `<div class="desc">${esc(lead ? desc : short(desc, 90))}</div>` : ""}`;
  if (!lead) return `<li>${body}</li>`;
  return `<li class="lead">${portrait(p, 120, itemOpts.photos)}<div class="body">${body}</div></li>`;
}
// 肖像（読み込めるまでは名前の頭文字）
function portrait(p, width, load = true) {
  const initial = esc([...nm(p)][0] || "");
  const img = p.img && load
    ? `<img src="${esc(commonsThumb(p.img, width))}" alt="" loading="lazy" decoding="async" onload="this.classList.add('ok')" onerror="this.remove()">` : "";
  return `<div class="portrait" data-pid="${esc(p.id)}" aria-hidden="true">${initial}${img}</div>`;
}

// ---------- 検索 ----------
// ひらがな→カタカナ、全角英数→半角、中黒・空白・記号を除いて小文字に
function normalize(s) {
  return (s || "").normalize("NFKC").toLowerCase()
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .replace(/[\s・･=＝\-‐.,'’"()（）]/g, "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "");
}

function search(q) {
  const k = normalize(q);
  if (!k) return [];
  const hits = [];
  for (const p of state.people) {
    // 名前の先頭で当たるものを優先し、同じなら知名度順
    if (p.key.includes(k)) hits.push({ p, head: p.key.includes("|" + k) });
  }
  return hits.sort((x, y) => (y.head - x.head) || byScore(x.p, y.p)).slice(0, 8).map((h) => h.p);
}

function bindSearch() {
  const box = $("q"), list = $("hits");
  let cur = -1, results = [];
  const show = () => {
    results = search(box.value);
    cur = results.length ? 0 : -1;
    if (!box.value.trim()) { list.hidden = true; return; }
    list.innerHTML = results.length
      ? results.map((p, i) => `<li class="${i === cur ? "on" : ""}" data-person="${esc(p.id)}">
          <b>${esc(nm(p))}</b><span class="muted"> ${esc(LANG === "ja" ? p.name.en : p.name.ja)} · ${lifeSpan(p)}</span>
          ${descOf(p) ? `<div class="muted small">${esc(short(descOf(p), 50))}</div>` : ""}</li>`).join("")
      : `<li class="muted">${t("no_hit")}</li>`;
    list.hidden = false;
  };
  box.addEventListener("input", show);
  box.addEventListener("focus", () => { if (box.value.trim()) show(); });
  box.addEventListener("keydown", (ev) => {
    if (!results.length) return;
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      cur = (cur + (ev.key === "ArrowDown" ? 1 : results.length - 1)) % results.length;
      [...list.children].forEach((li, i) => li.classList.toggle("on", i === cur));
    } else if (ev.key === "Enter" && cur >= 0) {
      ev.preventDefault();
      openCard(results[cur].id);
    }
  });
  document.addEventListener("click", (ev) => { if (!ev.target.closest(".search")) list.hidden = true; });
}

// ---------- 人物カード ----------
function openCard(id) {
  const p = state.byId.get(id);
  if (!p) return;
  state.cardId = id;
  $("hits").hidden = true;
  const rows = p.events.map((e) => `<li>${kindBadge(e.kind)}<span class="when-l">${esc(yearLabel(e.year))} · ${esc(ageLabel(e))}</span>
      <span>${esc(e.text[LANG])}</span><button type="button" class="go" data-age="${e.lo}">${esc(t("see_age"))}</button></li>`);
  if (p.deathAge != null) {
    rows.push(`<li><span class="badge died">${esc(LANG === "ja" ? "没" : "Died")}</span><span class="when-l">${esc(yearLabel(p.died.y))} · ${esc(t("at_age", { n: deathLabel(p) }))}</span>
      <span></span><button type="button" class="go" data-age="${p.deathLo}">${esc(t("see_age"))}</button></li>`);
  }
  const url = wikiUrl(p);
  const v = views(p);
  const photo = p.img ? `<figure class="photo">
      <img src="${esc(commonsThumb(p.img, 330))}" alt="${esc(nm(p))}" onerror="this.closest('figure').remove()">
      <figcaption id="credit"><a href="${esc(commonsPage(p.img))}" target="_blank" rel="noopener">Wikimedia Commons</a></figcaption>
    </figure>` : "";
  $("cardBody").innerHTML = `<div class="head"><div>
    <h3 id="cardName">${p.featured ? '<span class="feat">✦</span>' : ""}${esc(nm(p))}</h3>
    <div class="sub">${esc(LANG === "ja" ? p.name.en : p.name.ja)}</div>
    <div class="meta">${esc(t(`fields.${p.field}`))} · ${lifeSpan(p)}${p.deathAge != null ? ` · ${esc(t("died_at", { n: deathLabel(p) }))}` : ` · ${esc(t("living"))}`}</div>
    ${descOf(p) ? `<p class="cdesc">${esc(descOf(p))}</p>` : ""}
    </div>${photo}</div>
    ${lifeline(p)}
    <h4>${esc(t("life"))}</h4>
    <ul class="tl">${rows.join("") || `<li class="muted">${t("none")}</li>`}</ul>
    <div class="cfoot">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(t("wiki"))} ↗</a>` : ""}
      ${v ? `<span class="muted small">${esc(t("fame"))}: ${v.toLocaleString()}</span>` : ""}</div>`;
  const wasOpen = !$("card").hidden;
  $("card").hidden = false;
  if (!wasOpen) {
    state.cardReturn = document.activeElement;
    $("cardClose").focus({ preventScroll: true });
  }
  if (p.img) loadCredit(p.img);
}

// カードの上の小さな生涯の線：0〜100歳に出来事と没を置き、あなたの年齢に印。点を押すとその年齢へ
function lifeline(p) {
  // 狭い画面では座標の幅を縮め、文字と点が小さくなりすぎないようにする
  const W = window.innerWidth < 600 ? 360 : 560, x = (a) => 10 + (Math.min(a, AXIS_MAX) / AXIS_MAX) * (W - 20);
  const end = p.deathAge ?? ageBetween(p.born, today());
  let s = `<svg class="lifeline" viewBox="0 0 ${W} 46" aria-hidden="true">`;
  s += `<line x1="${x(0)}" x2="${x(AXIS_MAX)}" y1="24" y2="24" stroke="rgba(255,255,255,0.1)"/>`;
  s += `<line x1="${x(0)}" x2="${x(end)}" y1="24" y2="24" stroke="rgba(255,255,255,0.4)" stroke-width="2" stroke-linecap="round"/>`;
  const my = x(state.myAge + 0.5);
  s += `<line x1="${my}" x2="${my}" y1="12" y2="34" stroke="#fff" stroke-dasharray="2 3" stroke-opacity="0.8"/>`;
  s += `<text x="${my}" y="8" fill="#ece9e1" font-size="10" text-anchor="middle">${esc(t("you"))}</text>`;
  const dot = (a, col, title, age) => `<circle cx="${x(a)}" cy="24" r="5" fill="rgb(${col})" stroke="#0c1122" stroke-width="1.5" data-age="${age}" style="cursor:pointer"><title>${esc(title)}</title></circle>`;
  for (const e of p.events) s += dot(e.age, COLOR[e.kind], `${ageLabel(e)} — ${e.text[LANG]}`, e.lo);
  if (p.deathAge != null) s += dot(p.deathAge, COLOR.died, t("died_at", { n: deathLabel(p) }), p.deathLo);
  for (let a = 0; a <= MAX_AGE; a += 20) s += `<text x="${x(a)}" y="45" fill="#6a7090" font-size="9" text-anchor="middle">${a}</text>`;
  return s + "</svg>";
}

// ---------- 共有 ----------
// 見出しの3行と、この年齢で開けるURLをまとめる。共有メニューがあればそれを、なければクリップボードへ
function shareText() {
  const head = LANG === "ja" ? `${state.myAge}歳。` : `Age ${state.myAge}.`;
  return [head, ...(state.headLines || [])].join("\n");
}
async function share() {
  syncUrl();
  const url = location.href;
  const text = shareText();
  try {
    if (navigator.share) {
      await navigator.share({ title: t("title"), text, url });
      return;
    }
    await navigator.clipboard.writeText(`${text}\n${url}`);
    $("shareMsg").textContent = t("copied");
  } catch (e) {
    $("shareMsg").textContent = "";
  }
  setTimeout(() => { $("shareMsg").textContent = ""; }, 2500);
}

// ---------- 写真（Wikimedia Commons） ----------
// 画像は Commons の縮小版を直接読む。作者とライセンスは画像ごとに違うので、カードを開いたときに取りに行って添える
// 幅は Wikimedia の標準の段階（120 / 250 / 330 …）に合わせる
const commonsThumb = (f, w = 250) => `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(f)}?width=${w}`;
const commonsPage = (f) => `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(f)}`;
const creditCache = new Map();
async function loadCredit(file) {
  let c = creditCache.get(file);
  if (!c) {
    try {
      const url = "https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&origin=*"
        + "&prop=imageinfo&iiprop=extmetadata&iiextmetadatafilter=Artist|LicenseShortName&titles="
        + encodeURIComponent(`File:${file}`);
      const m = (await (await fetch(url)).json()).query.pages[0].imageinfo[0].extmetadata;
      // 作者欄は HTML。非表示の重複（display:none の span）を除いて文字だけにする
      const plain = (h) => {
        const d = document.createElement("div");
        d.innerHTML = h || "";
        d.querySelectorAll('[style*="display: none"],[style*="display:none"]').forEach((x) => x.remove());
        return d.textContent.replace(/\s+/g, " ").trim();
      };
      c = { artist: plain(m.Artist?.value), license: plain(m.LicenseShortName?.value) };
      creditCache.set(file, c);
    } catch (e) {
      return; // 取れなくても Commons へのリンクは出ている
    }
  }
  const el = $("credit");
  if (!el) return;
  const who = [c.artist && short(c.artist, 40), c.license].filter(Boolean).join(" / ");
  el.innerHTML = `${t("photo")}: ${esc(who || "")} · <a href="${esc(commonsPage(file))}" target="_blank" rel="noopener">Wikimedia Commons</a>`;
}

function closeCard() {
  if ($("card").hidden) return;
  $("card").hidden = true;
  state.cardId = null;
  state.cardReturn?.focus?.({ preventScroll: true });
  state.cardReturn = null;
}

// ---------- 画面に入っているか ----------
const onScreen = { cols: true, bars: true, colsDirty: false, barsDirty: false };
function watchOnScreen() {
  if (typeof IntersectionObserver !== "function") return;
  const io = new IntersectionObserver((es) => {
    for (const e of es) {
      const k = e.target.classList.contains("cols") ? "cols" : "bars";
      onScreen[k] = e.isIntersecting;
      if (e.isIntersecting && onScreen[k + "Dirty"]) {
        onScreen[k + "Dirty"] = false;
        if (k === "cols") renderColumns(); else drawLifebars();
      }
    }
  });
  io.observe(document.querySelector(".cols"));
  io.observe($("lifebars"));
}

// ---------- 大きさ ----------
// 描くたびに clientWidth を読むと、そのたびにレイアウトの計算が走って重い。
// ResizeObserver で大きさが変わったときだけ測って覚えておく（ないブラウザ・テストではその場で測る）
const sizes = {};
function size(id) {
  if (sizes[id]) return sizes[id];
  const el = $(id);
  const r = { w: el.clientWidth, h: el.clientHeight };
  if (typeof ResizeObserver === "function") sizes[id] = r;
  return r;
}
function watchSizes() {
  if (typeof ResizeObserver !== "function") return;
  const ro = new ResizeObserver((es) => {
    // ライフバーは行の数で高さが変わるので、幅が変わったときだけ描き直す（描き直し→高さの変化→… を繰り返さない）
    let changed = false;
    for (const e of es) {
      const id = e.target.id, old = sizes[id], r = { w: e.target.clientWidth, h: e.target.clientHeight };
      sizes[id] = r;
      if (!old || old.w !== r.w || (id === "sky" && old.h !== r.h)) changed = true;
    }
    if (changed) { layoutSlider(); drawSky(); drawLifebars(); }
  });
  ro.observe($("sky"));
  ro.observe($("lifebars"));
}

// ---------- 星空 ----------
const PAD = 28;
const ageToX = (a, w) => PAD + (a / AXIS_MAX) * (w - PAD * 2);
const xToAge = (x, w) => Math.max(0, Math.min(MAX_AGE, ((x - PAD) / (w - PAD * 2)) * AXIS_MAX));
// skyPoints: 星（位置・色・知名度）。年齢を変えても位置は変わらないので、画面の大きさ・分野・人数・言語が変わったときだけ作り直す
let skyPoints = [], skyByPerson = new Map(), skyKey = "", skyLayer = null, skyNear = [], skyBright = [];
const sky = { w: 0, h: 0, horizon: 0, flareAt: -1e9, flareAge: null, hoverAt: 0, raf: 0, visible: true };

// スライダーのつまみの中心が、星図上の「その年齢の帯」の中心に来るように置く。目盛りの間隔も合わせる
function layoutSlider() {
  const w = size("sky").w;
  if (!w) return;
  const x0 = ageToX(0.5, w), x1 = ageToX(MAX_AGE + 0.5, w);
  const s = $("view");
  s.style.marginLeft = `${x0 - THUMB / 2}px`;
  s.style.width = `${x1 - x0 + THUMB}px`;
  // 目盛り：0.5歳の位置から1歳ごと（太い線は10歳ごと）。つまみの中心が動ける範囲 = 幅 − つまみ
  s.style.setProperty?.("--step", `${(x1 - x0) / MAX_AGE}px`);
  s.style.setProperty?.("--x0", `${THUMB / 2}px`);
  const tag = $("dialTag");
  tag.textContent = LANG === "ja" ? `${state.view}歳` : `${state.view}`;
  tag.style.left = `${x0 + ((x1 - x0) * state.view) / MAX_AGE}px`;
}

function starAlpha(f) { return 0.16 + 0.62 * f; }
function starRadius(f) { return 0.8 + 2.3 * f; }

function buildSky(w, h, dpr) {
  const key = `${w}x${h}@${dpr}|${state.field}|${state.people.length}|${LANG}`;
  if (key === skyKey) return;
  skyKey = key;
  const horizon = Math.round(h * 0.56);
  Object.assign(sky, { w, h, horizon });
  skyPoints = [];
  skyByPerson = new Map();
  const add = (p, age, above, e) => {
    const r = above ? p.y1 : p.y2;
    const y = above ? 34 + r * (horizon - 52) : horizon + 22 + r * (h - horizon - 44);
    const s = score(p);
    const pt = { x: ageToX(age, w), y, p, age, above, e, col: e ? COLOR[e.kind] : COLOR.died, s, f: Math.max(0, Math.min(1, (s - 1.5) / 4)) };
    skyPoints.push(pt);
    if (!skyByPerson.has(p)) skyByPerson.set(p, []);
    skyByPerson.get(p).push(pt);
  };
  for (const p of state.people) {
    if (!visible(p)) continue;
    if (p.deathAge != null && p.deathAge < AXIS_MAX) add(p, p.deathAge, false, null);
    for (const e of p.events) if (e.age < AXIS_MAX) add(p, e.age, true, e);
  }
  skyPoints.sort((a, b) => a.s - b.s); // 有名な星ほど手前に
  // またたかせる星：明るい順に（多すぎると重いので上限つき）
  skyBright = skyPoints.filter((s) => s.f > 0.62).slice(-160).map((s, i) => ({ s, ph: (i * 2.399) % (Math.PI * 2), sp: 0.6 + ((i * 7) % 10) / 10 }));

  // 動かない層：天の川・地平線・目盛り・すべての星（暗めに）を一度だけ描いておく
  const c = document.createElement("canvas");
  if (!c.getContext) { skyLayer = null; return; }
  c.width = w * dpr; c.height = h * dpr;
  const g = c.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  // 地平線に沿った淡い光（上は暖色、下は寒色）
  const up = g.createLinearGradient(0, horizon - 120, 0, horizon);
  up.addColorStop(0, "rgba(243,201,105,0)");
  up.addColorStop(1, "rgba(243,201,105,0.05)");
  g.fillStyle = up; g.fillRect(0, horizon - 120, w, 120);
  const down = g.createLinearGradient(0, horizon, 0, horizon + 140);
  down.addColorStop(0, "rgba(143,180,255,0.06)");
  down.addColorStop(1, "rgba(143,180,255,0)");
  g.fillStyle = down; g.fillRect(0, horizon, w, 140);
  // 10歳ごとの縦の細い線
  g.strokeStyle = "rgba(255,255,255,0.035)";
  for (let a = 10; a < AXIS_MAX; a += 10) { const x = Math.round(ageToX(a, w)) + 0.5; g.beginPath(); g.moveTo(x, 26); g.lineTo(x, h - 14); g.stroke(); }
  // 地平線と目盛り
  g.strokeStyle = "rgba(255,255,255,0.16)";
  g.beginPath(); g.moveTo(PAD, horizon + 0.5); g.lineTo(w - PAD, horizon + 0.5); g.stroke();
  g.fillStyle = "rgba(255,255,255,0.42)";
  g.font = "500 10px 'Noto Sans JP', system-ui";
  g.textAlign = "center";
  for (let a = 0; a <= MAX_AGE; a += 10) {
    const x = ageToX(a, w);
    g.fillRect(Math.round(x), horizon - 3, 1, 7);
    g.fillText(a, x, horizon + 16);
  }
  g.textAlign = "left";
  g.fillStyle = "rgba(255,255,255,0.3)";
  g.font = "10px 'Noto Sans JP', system-ui";
  g.fillText(`▲ ${t("kinds.turning")} · ${t("kinds.bloom")}`, PAD, 18);
  g.fillText(`▼ ${t("legend_died")}`, PAD, h - 8);
  for (const s of skyPoints) {
    if (s.f > 0.7) { g.shadowColor = `rgba(${s.col},0.8)`; g.shadowBlur = 3 + 7 * s.f; }
    g.fillStyle = `rgba(${s.col},${starAlpha(s.f)})`;
    g.beginPath(); g.arc(s.x, s.y, starRadius(s.f), 0, Math.PI * 2); g.fill();
    g.shadowBlur = 0;
  }
  skyLayer = c;
}

// 年齢・分野・データが変わったときに呼ぶ。選んだ年齢の星を集め、灯る動きを始める
function drawSky() {
  const c = $("sky");
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const { w, h } = size("sky");
  if (!w || !h) return;
  if (c.width !== w * dpr || c.height !== h * dpr) { c.width = w * dpr; c.height = h * dpr; }
  buildSky(w, h, dpr);
  const A = state.view;
  skyNear = skyPoints.filter((s) => (s.e ? s.e.lo <= A && A <= s.e.hi : diedAt(s.p, A)));
  if (sky.flareAge !== A) { sky.flareAge = A; sky.flareAt = now(); }
  paintSky();
  wakeLoop();
}

function paintSky(tm = now()) {
  const c = $("sky");
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const { w, h, horizon } = sky;
  const g = c.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  if (skyLayer) g.drawImage(skyLayer, 0, 0, w, h);
  const A = state.view;
  const flare = animOn() ? easeOut((tm - sky.flareAt) / 650) : 1;

  // またたき：明るい星の明るさを少しだけ揺らす
  if (animOn()) {
    for (const b of skyBright) {
      const k = Math.sin(tm / 1000 * b.sp + b.ph);
      if (k < 0.55) continue;
      const s = b.s;
      g.fillStyle = `rgba(255,255,255,${(k - 0.55) * 0.9})`;
      g.beginPath(); g.arc(s.x, s.y, starRadius(s.f) * 0.55, 0, Math.PI * 2); g.fill();
    }
  }

  // 「今見ている年齢」の光の帯 [A, A+1)
  const bx0 = ageToX(A, w), bx1 = ageToX(A + 1, w), bw = Math.max(2, bx1 - bx0);
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, "rgba(255,255,255,0)");
  grad.addColorStop(0.5, "rgba(255,255,255,0.13)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(bx0 - bw * 1.5, 0, bw * 4, h);
  g.fillStyle = "rgba(255,255,255,0.08)";
  g.fillRect(bx0, 0, bw, h);

  // 触れている人の生涯を星座のように結ぶ。ほかの星は少し沈める
  const hv = state.hover;
  const hk = hv && animOn() ? easeOut((tm - sky.hoverAt) / 350) : hv ? 1 : 0;
  if (hv) {
    g.fillStyle = `rgba(4,6,16,${0.45 * hk})`;
    g.fillRect(0, 0, w, h);
  }

  // 選んだ年齢の星：大きく明るく灯る（年齢を変えた直後は光の輪が広がる）
  for (const s of skyNear) {
    const rad = 1.8 + 2.4 * s.f;
    if (flare < 1) {
      g.strokeStyle = `rgba(${s.col},${0.55 * (1 - flare)})`;
      g.lineWidth = 1;
      g.beginPath(); g.arc(s.x, s.y, rad + 14 * flare, 0, Math.PI * 2); g.stroke();
    }
    g.shadowColor = `rgba(${s.col},1)`;
    g.shadowBlur = 8 + 10 * s.f;
    g.fillStyle = `rgba(${s.col},${0.5 + 0.5 * flare})`;
    g.beginPath(); g.arc(s.x, s.y, rad * (0.6 + 0.4 * flare), 0, Math.PI * 2); g.fill();
    g.shadowBlur = 0;
    g.fillStyle = `rgba(255,255,255,${0.85 * flare})`;
    g.beginPath(); g.arc(s.x, s.y, rad * 0.4, 0, Math.PI * 2); g.fill();
  }

  if (hv) drawConstellation(g, hv, hk);

  // 選んだ年齢の、知名度の高い人に名前（重なるときは縦にずらす）
  g.font = "500 11.5px 'Noto Sans JP', system-ui";
  g.textAlign = "left";
  const placed = [];
  // 上（転機・開花）と下（没）のそれぞれに名前の枠を取る（有名な上の星だけで埋まらないように）
  const byFame = [...skyNear].sort((a, b) => b.s - a.s);
  const [nUp, nDown] = w < 600 ? [6, 3] : [11, 4];
  const labeled = [...byFame.filter((s) => s.above).slice(0, nUp), ...byFame.filter((s) => !s.above).slice(0, nDown)];
  g.globalAlpha = (hv ? 0.35 : 1) * flare;
  for (const s of labeled) {
    // 右に入らなければ左へ。どちらにも入らなければ広い側に置いて末尾を「…」にする
    let label = nm(s.p);
    let lw = g.measureText(label).width;
    const roomR = w - 8 - (s.x + 9), roomL = s.x - 9 - 8;
    const right = lw <= roomR || (lw > roomL && roomR >= roomL);
    const room = right ? roomR : roomL;
    if (lw > room) {
      while (label.length > 1 && g.measureText(label + "…").width > room) label = label.slice(0, -1);
      label += "…";
      lw = g.measureText(label).width;
    }
    const tx = right ? s.x + 9 : s.x - 9 - lw;
    let ty = s.y + 4;
    while (placed.some((b) => Math.abs(b.y - ty) < 14 && tx < b.x + b.w && b.x < tx + lw)) ty += 14;
    // 地平線（下の星なら下端）を越えるほど押し出された名前は描かない。下の欄に一覧がある
    if (ty > (s.above ? horizon - 6 : h - 16)) continue;
    placed.push({ x: tx, y: ty, w: lw });
    g.fillStyle = "rgba(5,7,15,0.7)";
    g.fillRect(tx - 3, ty - 11, lw + 6, 15);
    g.fillStyle = `rgba(${s.col},1)`;
    g.fillText(label, tx, ty);
  }
  g.globalAlpha = 1;

  // 帯の上に年齢
  g.fillStyle = "#fff";
  g.font = "700 14px 'Shippori Mincho', serif";
  g.textAlign = "center";
  g.fillText(LANG === "ja" ? `${A}歳` : `${A}`, Math.min(w - 22, Math.max(22, (bx0 + bx1) / 2)), 18);

  // 自分の年齢（見出しの年齢）
  if (state.myAge < AXIS_MAX && state.myAge !== A) {
    const mx = ageToX(state.myAge + 0.5, w);
    g.strokeStyle = "rgba(255,255,255,0.55)";
    g.setLineDash([2, 4]);
    g.beginPath(); g.moveTo(mx, 26); g.lineTo(mx, h - 14); g.stroke();
    g.setLineDash([]);
    g.fillStyle = "rgba(255,255,255,0.7)";
    g.font = "11px 'Noto Sans JP', system-ui";
    g.fillText(t("you"), mx, h - 2);
  }
}

// 星座：その人の出来事と没を年齢順に線で結び、年齢を添える
function drawConstellation(g, hv, k) {
  const pts = [...(skyByPerson.get(hv.p) || [])].sort((a, b) => a.age - b.age);
  if (pts.length > 1) {
    g.strokeStyle = `rgba(255,255,255,${0.55 * k})`;
    g.lineWidth = 1;
    g.setLineDash([]);
    // 線は少しずつ伸びる
    g.save();
    g.beginPath();
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    g.setLineDash([len * k, len]);
    pts.forEach((s, i) => (i ? g.lineTo(s.x, s.y) : g.moveTo(s.x, s.y)));
    g.stroke();
    g.restore();
  }
  g.font = "500 10px 'Noto Sans JP', system-ui";
  g.textAlign = "center";
  for (const s of pts) {
    g.shadowColor = `rgba(${s.col},1)`;
    g.shadowBlur = 14;
    g.fillStyle = `rgba(${s.col},1)`;
    g.beginPath(); g.arc(s.x, s.y, 4 + (s === hv ? 2 : 0), 0, Math.PI * 2); g.fill();
    g.shadowBlur = 0;
    g.strokeStyle = `rgba(255,255,255,${0.9 * k})`;
    g.beginPath(); g.arc(s.x, s.y, 8 + (s === hv ? 2 : 0), 0, Math.PI * 2); g.stroke();
    const a = s.e ? ageLabel(s.e) : t("died_at", { n: deathLabel(s.p) });
    g.fillStyle = `rgba(255,255,255,${0.9 * k})`;
    g.fillText(a, s.x, s.y + (s.above ? -14 : 22));
  }
}

function onSkyHover(ev) {
  const c = $("sky");
  const r = c.getBoundingClientRect();
  const x = ev.clientX - r.left, y = ev.clientY - r.top;
  let bestPt = null, bd = 196;
  for (const s of skyPoints) {
    const d = (s.x - x) ** 2 + (s.y - y) ** 2 - s.s * 10;
    if (d < bd) { bd = d; bestPt = s; }
  }
  const tip = $("tip");
  if (bestPt?.p !== state.hover?.p) sky.hoverAt = now();
  state.hover = bestPt;
  if (!bestPt) { tip.hidden = true; paintSky(); return; }
  const p = bestPt.p;
  const head = bestPt.e ? `${yearLabel(bestPt.e.year)} · ${ageLabel(bestPt.e)}` : t("died_at", { n: deathLabel(p) });
  const body = bestPt.e ? `${t(`kinds.${bestPt.e.kind}`)}: ${bestPt.e.text[LANG]}` : "";
  const desc = descOf(p);
  const img = p.img ? `<img src="${esc(commonsThumb(p.img, 120))}" alt="" onerror="this.remove()">` : "";
  tip.innerHTML = `${img}<b>${esc(nm(p))}</b><span class="muted">${lifeSpan(p)} · ${esc(head)}</span>`
    + (body ? `<span>${esc(body)}</span>` : "") + (desc ? `<span class="muted">${esc(short(desc, 60))}</span>` : "");
  tip.hidden = false;
  // 星座の線を隠さないよう、その人の星の重心から遠い側の上の隅に置く
  const tw = tip.offsetWidth || 270;
  const pts = skyByPerson.get(p) || [bestPt];
  const cx = pts.reduce((a, s) => a + s.x, 0) / pts.length;
  tip.style.left = `${cx > r.width / 2 ? 16 : r.width - tw - 16}px`;
  tip.style.top = "30px";
  c.style.cursor = "pointer";
  paintSky();
  wakeLoop();
}
function clearHover() {
  state.hover = null;
  $("tip").hidden = true;
  $("sky").style.cursor = "";
  paintSky();
}

// ---------- 背景の宇宙 ----------
// ページの後ろに固定した星空。ゆっくりまたたき、スクロールに少し遅れてついてくる。ときどき流れ星
const cosmos = { stars: [], w: 0, h: 0, meteor: null, nextMeteor: 0 };
function buildCosmos() {
  const c = $("cosmos");
  if (!c || !c.getContext) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cosmos.w = window.innerWidth; cosmos.h = window.innerHeight;
  c.width = cosmos.w * dpr; c.height = cosmos.h * dpr;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const n = Math.round((cosmos.w * cosmos.h) / 5200);
  cosmos.stars = Array.from({ length: n }, () => ({ x: rnd(), y: rnd() * 1.6, r: rnd() ** 3 * 1.3 + 0.25, a: 0.2 + rnd() * 0.6, ph: rnd() * 6.28, sp: 0.3 + rnd() * 0.9, d: 0.02 + rnd() * 0.08 }));
  paintCosmos();
}
function paintCosmos(tm = now()) {
  const c = $("cosmos");
  if (!c || !c.getContext || !cosmos.stars.length) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const g = c.getContext("2d");
  const { w, h } = cosmos;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const sy = window.scrollY || 0;
  for (const s of cosmos.stars) {
    const y = ((s.y * h - sy * s.d) % (h * 1.6) + h * 1.6) % (h * 1.6);
    if (y > h) continue;
    const tw = canAnimate ? 0.65 + 0.35 * Math.sin(tm / 1000 * s.sp + s.ph) : 1;
    g.fillStyle = `rgba(225,230,255,${s.a * tw})`;
    g.beginPath(); g.arc(s.x * w, y, s.r, 0, Math.PI * 2); g.fill();
  }
  // 流れ星
  if (!canAnimate) return;
  if (!cosmos.meteor && tm > cosmos.nextMeteor) {
    if (cosmos.nextMeteor) cosmos.meteor = { t0: tm, x: w * (0.2 + Math.random() * 0.7), y: h * Math.random() * 0.4, len: 120 + Math.random() * 100 };
    cosmos.nextMeteor = tm + 7000 + Math.random() * 9000;
  }
  const m = cosmos.meteor;
  if (m) {
    const k = (tm - m.t0) / 900;
    if (k >= 1) { cosmos.meteor = null; return; }
    const hx = m.x - 260 * k, hy = m.y + 120 * k;
    const gr = g.createLinearGradient(hx, hy, hx + m.len, hy - m.len * 0.46);
    gr.addColorStop(0, `rgba(255,255,255,${0.8 * (1 - k)})`);
    gr.addColorStop(1, "rgba(255,255,255,0)");
    g.strokeStyle = gr; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(hx, hy); g.lineTo(hx + m.len, hy - m.len * 0.46); g.stroke();
  }
}

// ---------- 動きの心臓部 ----------
// 一つの requestAnimationFrame で、背景と星図をまとめて描く。タブが裏にあるとき・星図が画面外のときは描かない
let loopOn = false;
function wakeLoop() {
  if (!canAnimate || loopOn) return;
  loopOn = true;
  requestAnimationFrame(tick);
}
function tick(tm) {
  if (document.hidden) { loopOn = false; return; }
  paintCosmos(tm);
  if (sky.visible && sky.w) paintSky(tm);
  requestAnimationFrame(tick);
}
function bindMotion() {
  watchSizes();
  watchOnScreen();
  buildCosmos();
  // 節が画面に入ったら浮かび上がる（動きを減らす設定・非対応のブラウザでは最初から見えている）
  if (animOn() && typeof IntersectionObserver === "function") {
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
    }), { rootMargin: "0px 0px -8% 0px" });
    document.querySelectorAll(".sec-head, .sky-wrap, .col, .about-grid > *, #lifebars").forEach((el) => {
      el.classList.add("reveal");
      io.observe(el);
    });
  }
  if (typeof IntersectionObserver === "function") {
    new IntersectionObserver((es) => { sky.visible = es[0].isIntersecting; }).observe($("sky"));
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) wakeLoop(); });
  if (!canAnimate) window.addEventListener("scroll", () => paintCosmos(), { passive: true });
  wakeLoop();
}

// ---------- ライフバー ----------
// grow=true のときだけ線が伸びる動き（年齢を確定したとき。ドラッグ中は動かさない）
function drawLifebars(grow = false) {
  const svg = $("lifebars");
  const w = size("lifebars").w || 800;
  const A = state.view;
  // 表示する人：この年齢で没した人・この年齢の転機/開花・この先に花開く人から、知名度の高い順に
  const pick = [];
  const push = (p) => { if (p && !pick.includes(p) && pick.length < 8) pick.push(p); };
  const L = listsAt(A);
  L.died.slice(0, 3).forEach(push);
  L.now.slice(0, 3).forEach((x) => push(x.p));
  L.later.slice(0, 2).forEach((x) => push(x.p));

  const labelW = Math.min(180, w * 0.3);
  const x = (a) => labelW + (a / AXIS_MAX) * (w - labelW - 16);
  const rowH = 30;
  const rows = [{ you: true }, ...pick.map((p) => ({ p }))];
  const H = rows.length * rowH + 30;
  svg.setAttribute("viewBox", `0 0 ${w} ${H}`);
  svg.setAttribute("height", H);
  svg.setAttribute("aria-label", t("lifebars"));

  let s = `<defs><linearGradient id="youGrad" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.25"/><stop offset="1" stop-color="#fff" stop-opacity="0.95"/></linearGradient></defs>`;
  s += `<g class="axis">`;
  for (let a = 0; a <= MAX_AGE; a += w < 520 ? 20 : 10) s += `<text x="${x(a)}" y="${H - 6}" text-anchor="middle">${a}</text><line x1="${x(a)}" x2="${x(a)}" y1="0" y2="${H - 20}" stroke="rgba(255,255,255,0.05)"/>`;
  s += `</g>`;
  s += `<rect x="${x(A)}" y="0" width="${x(A + 1) - x(A)}" height="${H - 20}" fill="rgba(243,201,105,0.12)"/>`;
  rows.forEach((r, i) => {
    const y = i * rowH + 16;
    const delay = grow ? `style="animation-delay:${i * 60}ms"` : "";
    if (r.you) {
      const a = state.myAge + 0.5;
      s += `<text x="0" y="${y + 4}" font-weight="700">${esc(t("you"))}</text>`;
      s += `<rect class="${grow ? "grow" : ""}" ${delay} x="${x(0)}" y="${y - 4}" width="${x(Math.min(a, AXIS_MAX)) - x(0)}" height="8" rx="4" fill="url(#youGrad)"/>`;
      s += `<circle cx="${x(Math.min(a, AXIS_MAX))}" cy="${y}" r="5" fill="#fff" style="filter:drop-shadow(0 0 6px #fff)"/>`;
      return;
    }
    const p = r.p;
    const end = p.deathAge ?? ageBetween(p.born, today());
    s += `<g class="row" data-pid="${esc(p.id)}"><rect x="0" y="${y - rowH / 2}" width="${w}" height="${rowH}" fill="transparent"/>`;
    s += `<text class="lbl" x="0" y="${y + 4}">${p.featured ? "✦ " : ""}${esc(short(nm(p), 16))}</text>`;
    s += `<rect class="${grow ? "grow" : ""}" ${delay} x="${x(0)}" y="${y - 2}" width="${x(Math.min(end, AXIS_MAX)) - x(0)}" height="4" rx="2" fill="rgba(255,255,255,0.2)"/>`;
    if (p.deathAge != null) s += `<circle cx="${x(Math.min(end, AXIS_MAX))}" cy="${y}" r="4.5" fill="rgb(${COLOR.died})"><title>${esc(t("died_at", { n: deathLabel(p) }))}</title></circle>`;
    else s += `<text x="${x(Math.min(end, AXIS_MAX)) + 6}" y="${y + 4}" fill="#9198b0" font-size="10">${esc(t("living"))}</text>`;
    for (const e of p.events) s += `<circle cx="${x(Math.min(e.age, AXIS_MAX))}" cy="${y}" r="4.5" fill="rgb(${COLOR[e.kind]})" stroke="#05070f" stroke-width="1"><title>${esc(ageLabel(e) + " — " + e.text[LANG])}</title></circle>`;
    s += `</g>`;
  });
  svg.innerHTML = s;
}

// ---------- 起動 ----------
bindInputs();
loadInputs();
render();
bindMotion();
loadData();
