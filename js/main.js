// 画面の流れ：タイトル → 勢力選択 → メイン（マップ）
import { loadGame, citiesOf, officersIn, isRuler } from './data.js';
import { createMap } from './map.js';
import { endTurn } from './turn.js';
import { saveGame, loadSave, deleteSave } from './save.js';
import { TABS, COMMANDS, RES_NAME, costOf, costText, blocked, execute,
  ownNeighbors, enemyNeighbors, marchFood, MAX_MARCH_OFFICERS,
  hireTargets, hireChance, rewardable } from './commands.js';

const $ = s => document.querySelector(s);
const fmt = n => n.toLocaleString('ja-JP');
const esc = s => String(s).replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);

let game = null;
let map = null;

function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id));
}

// ---------- タイトル ----------
// セーブがあれば「つづきから」を押せるようにし、内容を下に表示する
function renderTitle() {
  const s = loadSave();
  $('[data-act=continue]').disabled = !s;
  $('#save-info').textContent = s
    ? `${s.game.factions[s.game.player].name}　${s.game.year}年${s.game.month}月（${new Date(s.savedAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} 保存）`
    : '';
}
renderTitle();

async function newGame() {
  try {
    game = await loadGame('207');
  } catch (err) {
    $('#load-msg').textContent = 'データを読み込めませんでした。サーバー経由（http://〜）で開いてください。';
    console.error(err);
    return;
  }
  renderFactionList();
  show('scr-select');
}

$('[data-act=new]').addEventListener('click', () => {
  if (!loadSave()) return newGame();
  openSheet(`
    <h3>はじめから遊びますか？</h3>
    <p class="lead">新しいゲームで次の月に進むと、今のセーブは上書きされます</p>
    <div class="row"><button class="btn" data-close>やめる</button><button class="btn primary" data-ok>はじめから</button></div>`);
  on('[data-close]', closeSheet);
  on('[data-ok]', () => { closeSheet(); newGame(); });
});

$('[data-act=continue]').addEventListener('click', () => {
  const s = loadSave();
  if (!s) return renderTitle();
  game = s.game;
  startMain();
  toast(`${game.year}年${game.month}月から再開しました`);
});

// ---------- 勢力選択 ----------
let pick = null;
function renderFactionList() {
  pick = null;
  $('[data-act=start]').disabled = true;
  $('#difficulty').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === game.difficulty));
  const list = $('#faction-list');
  list.innerHTML = '';
  for (const fac of Object.values(game.factions)) {
    const ruler = game.officers[fac.ruler];
    const nCity = citiesOf(game, fac.id).length;
    const nOff = Object.values(game.officers).filter(o => o.faction === fac.id).length;
    const b = document.createElement('button');
    b.className = 'fac';
    b.innerHTML = `<span class="sw" style="background:${fac.color}"></span>
      <span><div class="nm">${esc(ruler.name)}</div><div class="meta">${esc(fac.name)}・武将${nOff}人</div></span>
      <span class="cnt"><b>${nCity}</b> 都市</span>`;
    b.addEventListener('click', () => {
      pick = fac.id;
      list.querySelectorAll('.fac').forEach(x => x.classList.toggle('on', x === b));
      $('[data-act=start]').disabled = false;
    });
    list.appendChild(b);
  }
}
$('#difficulty').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  game.difficulty = b.dataset.v;
  $('#difficulty').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
});
$('[data-act=back]').addEventListener('click', () => show('scr-title'));
$('[data-act=start]').addEventListener('click', () => {
  game.player = pick;
  startMain();
});

// ---------- メイン ----------
function startMain() {
  show('scr-main');
  renderStatus();
  // 前のゲームのマップ操作が残らないよう、地図を新しい要素に入れ替えてから作る
  const old = $('#map'), svg = old.cloneNode(false);
  old.replaceWith(svg);
  map = createMap(svg, game, renderCity);
  const home = citiesOf(game, game.player)[0];
  map.select(home ? home.id : null);
}

function renderStatus() {
  const fac = game.factions[game.player];
  const mine = citiesOf(game, game.player);
  $('#st-date').textContent = `${game.year}年${game.month}月`;
  const chip = $('#st-faction');
  chip.textContent = fac.name;
  chip.style.background = fac.color;
  $('#st-gold').textContent = fmt(mine.reduce((s, c) => s + c.gold, 0));
  $('#st-food').textContent = fmt(mine.reduce((s, c) => s + c.food, 0));
}

const PARAMS = [
  ['population', '人口'], ['gold', '金'], ['food', '兵糧'],
  ['troops', '兵士'], ['training', '訓練'], ['order', '治安'],
  ['farm', '農業'], ['commerce', '商業'], ['defense', '防御'],
];
const facChip = fid => fid
  ? `<span class="chip" style="background:${game.factions[fid].color}">${esc(game.factions[fid].name)}</span>`
  : '<span class="chip" style="background:#666">空白地</span>';

let current = null;   // 選択中の都市id
const outside = o => o.status === 'free' || o.status === 'captive';   // どの勢力にも属していない

function renderCity(id) {
  current = id;
  const panel = $('#city-panel');
  const c = id ? game.cities[id] : null;
  $('#btn-cmd').disabled = !c || c.owner !== game.player || !!game.acted[id];
  if (!c) { panel.innerHTML = '<p class="hint">都市をタップすると情報が出ます</p>'; return; }
  const state = c.owner !== game.player ? '' : game.acted[id] ? '<span class="done">今月は命令済み</span>' : '<span class="todo">命令できます</span>';
  const offs = officersIn(game, id).sort((a, b) =>
    (isRuler(game, b) - isRuler(game, a)) || (outside(a) - outside(b)) || (b.lead - a.lead));

  const rows = offs.map(o => {
    const tag = isRuler(game, o) ? '<span class="tag">君主</span>'
      : o.status === 'free' ? '<span class="tag free">在野</span>'
      : o.status === 'captive' ? '<span class="tag free">捕虜</span>'
      : o.status === 'march' ? '<span class="tag">出陣中</span>' : '';
    const loyal = outside(o) ? '―' : o.loyalty;
    return `<tr><td>${esc(o.name)}${tag}</td><td>${o.lead}</td><td>${o.war}</td><td>${o.int}</td><td>${o.pol}</td><td>${loyal}</td></tr>`;
  }).join('');

  panel.innerHTML = `
    <div class="ph"><h3>${esc(c.name)}</h3><span class="rg">${esc(c.region)}</span>${facChip(c.owner)}${state}</div>
    <div class="grid">${PARAMS.map(([k, n]) => `<div><span>${n}</span><b>${fmt(c[k])}</b></div>`).join('')}</div>
    <div class="sec">武将 ${offs.length}人</div>
    ${offs.length ? `<table class="olist"><tr><th>名前</th><th>統率</th><th>武力</th><th>知力</th><th>政治</th><th>忠誠</th></tr>${rows}</table>` : '<p class="hint">武将がいません</p>'}`;
  panel.scrollTop = 0;
}

// ---------- せり上がるパネル ----------
// modal: 背景をタップしても閉じない（戦闘の演出など、順番に見せたいとき）
const sheet = $('#sheet'), sheetBody = sheet.querySelector('.sheet-body');
let sheetModal = false;
function openSheet(html, modal = false) { sheetBody.innerHTML = html; sheet.hidden = false; sheetModal = modal; sheetBody.scrollTop = 0; }
function closeSheet() { sheet.hidden = true; sheetBody.innerHTML = ''; }
sheet.querySelector('.backdrop').addEventListener('click', () => { if (!sheetModal) closeSheet(); });
const on = (sel, fn) => sheetBody.querySelectorAll(sel).forEach(b => b.addEventListener('click', fn));

let toastTimer = 0;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3000);
}

function refreshAll() {
  renderStatus();
  map.refresh();
  renderCity(current);
}

function run(cmd, officer, opts) {
  const msg = execute(game, cmd, game.cities[current], officer, opts);
  closeSheet();
  refreshAll();
  toast(msg);
}

// ---------- コマンド ----------
let cmdTab = 'domestic';
$('#btn-cmd').addEventListener('click', () => openCommands());

function openCommands() {
  const c = game.cities[current];
  const tab = TABS.find(t => t.id === cmdTab);
  const list = COMMANDS.filter(cmd => cmd.tab === cmdTab).map(cmd => {
    const why = blocked(game, cmd, c);
    return `<button class="cmd" data-cmd="${cmd.id}" ${why ? 'disabled' : ''}>
      <span class="nm">${cmd.name}</span><span class="ds">${cmd.desc}</span>
      <span class="cs">${costText(costOf(cmd, c))}${why ? `<small>${why}</small>` : ''}</span></button>`;
  }).join('') + (tab.note ? `<p class="hint">${tab.note}</p>` : '');
  openSheet(`
    <h3>${esc(c.name)}への命令</h3>
    <p class="lead">金 ${fmt(c.gold)}・兵糧 ${fmt(c.food)}・兵士 ${fmt(c.troops)}</p>
    <div class="tabs">${TABS.map(t => `<button data-tab="${t.id}" class="${t.id === cmdTab ? 'on' : ''}">${t.name}</button>`).join('')}</div>
    <div class="list">${list}</div>
    <div class="row"><button class="btn" data-close>閉じる</button></div>`);
  on('[data-tab]', e => { cmdTab = e.currentTarget.dataset.tab; openCommands(); });
  on('[data-cmd]', e => {
    const cmd = COMMANDS.find(x => x.id === e.currentTarget.dataset.cmd);
    if (cmd.form === 'march') openMarch(cmd); else openOfficers(cmd);
  });
  on('[data-close]', closeSheet);
}

// ---------- 武将選択 ----------
const SORTS = [['lead', '統率'], ['war', '武力'], ['int', '知力'], ['pol', '政治'], ['loyalty', '忠誠']];
const statName = k => SORTS.find(s => s[0] === k)[1];
const myOfficers = c => officersIn(game, c.id).filter(o => o.faction === game.player && o.status === 'normal');

function openOfficers(cmd, sortKey = cmd.stat ?? cmd.sortBy) {
  const c = game.cities[current];
  // 褒美は与える相手を選ぶ（君主・忠誠100は除く）。忠誠は低い順に並べる
  const pool = cmd.id === 'reward' ? rewardable(game, c) : myOfficers(c);
  const offs = pool.sort((a, b) => sortKey === 'loyalty' ? a.loyalty - b.loyalty : b[sortKey] - a[sortKey]);
  const rows = offs.map(o => {
    const cell = k => `<td class="${k === cmd.stat ? 'hl' : ''}">${o[k]}</td>`;
    return `<tr class="o" data-id="${o.id}"><td>${esc(o.name)}</td>${['lead', 'war', 'int', 'pol', 'loyalty'].map(cell).join('')}
      <td class="eff">${cmd.effect ? cmd.effect(o, c) : ''}</td></tr>`;
  }).join('');
  openSheet(`
    <h3>${cmd.name}：${cmd.id === 'reward' ? '与える相手を選ぶ' : '武将を選ぶ'}</h3>
    <p class="lead">${cmd.desc}。${cmd.stat ? `${statName(cmd.stat)}が高いほど効果が大きい` : ''}</p>
    <div class="sorts">${SORTS.map(([k, n]) => `<button data-sort="${k}" class="${k === sortKey ? 'on' : ''}">${n}順</button>`).join('')}</div>
    <div class="list"><table class="olist pick">
      <tr><th>名前</th><th>統率</th><th>武力</th><th>知力</th><th>政治</th><th>忠誠</th><th>${cmd.effect ? '効果' : ''}</th></tr>${rows}</table></div>
    <div class="row"><button class="btn" data-back>戻る</button></div>`);
  on('[data-sort]', e => openOfficers(cmd, e.currentTarget.dataset.sort));
  on('tr.o', e => {
    const o = game.officers[e.currentTarget.dataset.id];
    if (cmd.form === 'transport') openTransport(cmd, o);
    else if (cmd.form === 'move') openMove(cmd, o);
    else if (cmd.form === 'hire') openHire(cmd, o);
    else run(cmd, o);
  });
  on('[data-back]', openCommands);
}

// 行き先の都市ボタン
function targetButtons(cities) {
  return `<div class="tgts">${cities.map(t => {
    const n = officersIn(game, t.id).filter(o => o.faction === t.owner && o.status === 'normal').length;
    const col = t.owner ? game.factions[t.owner].color : '#888';
    return `<button class="tgt" data-to="${t.id}"><span class="sw" style="background:${col}"></span>
      <span><b>${esc(t.name)}</b><small>兵 ${fmt(t.troops)}・防御 ${t.defense}・武将 ${n}</small></span></button>`;
  }).join('')}</div>`;
}
const markTarget = to => sheetBody.querySelectorAll('.tgt').forEach(b => b.classList.toggle('on', b.dataset.to === to));

// ---------- 移動 ----------
function openMove(cmd, o) {
  const c = game.cities[current];
  openSheet(`
    <h3>移動：${esc(o.name)}の行き先</h3>
    <p class="lead">行き先をタップすると移動します</p>
    <div class="list">${targetButtons(ownNeighbors(game, c))}</div>
    <div class="row"><button class="btn" data-back>戻る</button></div>`);
  on('.tgt', e => run(cmd, o, { to: e.currentTarget.dataset.to }));
  on('[data-back]', () => openOfficers(cmd));
}

// ---------- 登用 ----------
function openHire(cmd, o) {
  const c = game.cities[current];
  const rows = hireTargets(game, c).map(t => {
    const p = Math.round(hireChance(game, o, t) * 100);
    const kind = t.status === 'captive' ? `捕虜（元 ${t.from && game.factions[t.from] ? esc(game.factions[t.from].name) : '在野'}）` : '在野';
    const tries = t.tries?.[o.faction] ? `・訪問 ${t.tries[o.faction]}回` : '';
    return `<button class="tgt" data-t="${t.id}"><span class="sw" style="background:#888"></span>
      <span><b>${esc(t.name)}</b><small>${kind}・統${t.lead} 武${t.war} 知${t.int} 政${t.pol}${tries}</small></span>
      <span class="eff">${t.visits && p === 0 ? '？' : `${p}%`}</span></button>`;
  }).join('');
  openSheet(`
    <h3>登用：${esc(o.name)}が誘う相手</h3>
    <p class="lead">数字は成功の見込み。断られても、通うほど成功しやすくなる</p>
    <div class="list"><div class="tgts">${rows}</div></div>
    <div class="row"><button class="btn" data-back>戻る</button></div>`);
  on('[data-t]', e => run(cmd, o, { target: e.currentTarget.dataset.t }));
  on('[data-back]', () => openOfficers(cmd));
}

// ---------- 輸送 ----------
function slider(key, max) {
  return `<label class="amt"><span>${RES_NAME[key]}</span><input type="range" data-k="${key}" min="0" max="${max}" value="0" ${max ? '' : 'disabled'}><b data-v="${key}">0</b></label>`;
}

function openTransport(cmd, o) {
  const c = game.cities[current];
  const targets = ownNeighbors(game, c);
  const st = { to: targets.length === 1 ? targets[0].id : null, gold: 0, food: 0, troops: 0 };
  openSheet(`
    <h3>輸送：${esc(c.name)}から送る</h3>
    <p class="lead">担当 ${esc(o.name)}</p>
    <div class="list">
      <div class="sec">送り先</div>${targetButtons(targets)}
      <div class="sec">送る量</div>${slider('gold', c.gold)}${slider('food', c.food)}${slider('troops', c.troops)}
    </div>
    <div class="row"><button class="btn" data-back>戻る</button><button class="btn primary" data-go>輸送する</button></div>`);
  const sync = () => {
    markTarget(st.to);
    sheetBody.querySelector('[data-go]').disabled = !st.to || !(st.gold || st.food || st.troops);
  };
  on('.tgt', e => { st.to = e.currentTarget.dataset.to; sync(); });
  sheetBody.querySelectorAll('input[type=range]').forEach(r => r.addEventListener('input', () => {
    st[r.dataset.k] = +r.value;
    sheetBody.querySelector(`[data-v=${r.dataset.k}]`).textContent = fmt(+r.value);
    sync();
  }));
  on('[data-back]', () => openOfficers(cmd));
  on('[data-go]', () => run(cmd, o, { to: st.to, gold: st.gold, food: st.food, troops: st.troops }));
  sync();
}

// ---------- 出陣 ----------
function openMarch(cmd) {
  const c = game.cities[current];
  const targets = enemyNeighbors(game, c);
  const offs = myOfficers(c).sort((a, b) => b.lead - a.lead);
  const maxT = Math.min(c.troops, c.food * 5);
  const st = { to: targets.length === 1 ? targets[0].id : null, sel: new Set(offs.slice(0, 1).map(o => o.id)), troops: maxT };
  const rows = offs.map(o => `<tr class="o" data-id="${o.id}"><td><span class="ck"></span>${esc(o.name)}</td>
    <td class="hl">${o.lead}</td><td>${o.war}</td><td>${o.int}</td><td>${o.loyalty}</td></tr>`).join('');
  openSheet(`
    <h3>出陣：${esc(c.name)}から</h3>
    <p class="lead">兵士 ${fmt(c.troops)}・兵糧 ${fmt(c.food)}（兵数÷5の兵糧を持っていく）</p>
    <div class="list">
      <div class="sec">攻め先</div>${targetButtons(targets)}
      <div class="sec">武将（最大${MAX_MARCH_OFFICERS}人。統率が一番高い武将が大将）</div>
      <table class="olist pick"><tr><th>名前</th><th>統率</th><th>武力</th><th>知力</th><th>忠誠</th></tr>${rows}</table>
      <div class="sec">兵数</div>
      <label class="amt"><span>兵士</span><input type="range" min="1" max="${maxT}" value="${maxT}"><b></b></label>
      <p class="lead" data-cost></p>
    </div>
    <div class="row"><button class="btn" data-back>戻る</button><button class="btn primary" data-go>出陣する</button></div>`);
  const range = sheetBody.querySelector('input[type=range]');
  const sync = () => {
    markTarget(st.to);
    sheetBody.querySelectorAll('tr.o').forEach(tr => tr.classList.toggle('on', st.sel.has(tr.dataset.id)));
    sheetBody.querySelector('.amt b').textContent = fmt(st.troops);
    sheetBody.querySelector('[data-cost]').textContent =
      `持っていく兵糧 ${fmt(marchFood(st.troops))}／${c.name}に残る兵士 ${fmt(c.troops - st.troops)}`;
    sheetBody.querySelector('[data-go]').disabled = !st.to || !st.sel.size || st.troops < 1;
  };
  on('.tgt', e => { st.to = e.currentTarget.dataset.to; sync(); });
  on('tr.o', e => {
    const id = e.currentTarget.dataset.id;
    if (st.sel.has(id)) st.sel.delete(id);
    else if (st.sel.size < MAX_MARCH_OFFICERS) st.sel.add(id);
    else toast(`武将は${MAX_MARCH_OFFICERS}人まで`);
    sync();
  });
  range.addEventListener('input', () => { st.troops = +range.value; sync(); });
  on('[data-back]', openCommands);
  on('[data-go]', () => {
    const officers = offs.filter(o => st.sel.has(o.id)).map(o => o.id);   // 統率順なので先頭が大将
    run(cmd, game.officers[officers[0]], { to: st.to, officers, troops: st.troops });
  });
  sync();
}

// ---------- メニュー ----------
$('#btn-menu').addEventListener('click', () => {
  openSheet(`
    <h3>メニュー</h3>
    <p class="lead">毎月のターン終了時に自動でセーブしています。月の途中でやめるときは「セーブして中断」でタイトルに戻ります</p>
    <div class="row"><button class="btn" data-close>閉じる</button><button class="btn primary" data-quit>セーブして中断</button></div>`);
  on('[data-close]', closeSheet);
  on('[data-quit]', () => {
    const ok = saveGame(game);
    closeSheet();
    renderTitle();
    show('scr-title');
    if (!ok) $('#load-msg').textContent = 'セーブできませんでした（ブラウザの保存領域が使えません）';
  });
});

// ---------- ターン終了 ----------
$('#btn-end').addEventListener('click', () => {
  const left = citiesOf(game, game.player).filter(c => !game.acted[c.id]);
  if (!left.length) return doEndTurn();
  openSheet(`
    <h3>ターンを終えますか？</h3>
    <p class="lead">まだ命令していない都市があります：${left.map(c => esc(c.name)).join('、')}</p>
    <div class="row"><button class="btn" data-close>戻る</button><button class="btn primary" data-ok>ターン終了</button></div>`);
  on('[data-close]', closeSheet);
  on('[data-ok]', doEndTurn);
});

function doEndTurn() {
  const r = endTurn(game);
  // 毎月自動でセーブ。ゲームが終わったらセーブを消す
  if (r.end) deleteSave(); else saveGame(game);
  const mine = r.battles.filter(b => b.mine);
  const next = i => {
    if (i < mine.length) return showBattle(mine[i], () => next(i + 1));
    refreshAll();
    if (r.end) showEnd(r.end); else showReport(r.report, r.battles.filter(b => !b.mine && b.outcome === 'capture'));
  };
  next(0);
}

// news: 自勢力が関わらない占領（他勢力どうしの戦い）
function showReport(r, news = []) {
  const lines = [`金の収入 <b>+${fmt(r.gold)}</b>`];
  if (r.foodIn) lines.push(`兵糧の収穫 <b>+${fmt(r.foodIn)}</b>`);
  lines.push(`兵糧の消費 <b>−${fmt(r.foodOut)}</b>`);
  for (const d of r.deserted) lines.push(`<span class="warn">${esc(d.city)}：兵糧が足りず兵士 ${fmt(d.lost)} が逃亡</span>`);
  for (const n of r.left ?? []) lines.push(`<span class="warn">${esc(n)}が忠誠を失い、出奔した</span>`);
  if (news.length) lines.push('<br><b>各地の情勢</b>');
  for (const b of news) {
    const A = game.factions[b.attacker];
    lines.push(`${esc(A.name)}が${esc(game.cities[b.to].name)}を占領した` + (b.destroyed ? `（${esc(game.factions[b.destroyed].name)}は滅亡）` : ''));
  }
  openSheet(`
    <h3>${r.year}年${r.month}月</h3>
    <div class="report">${lines.join('<br>')}</div>
    <div class="row"><button class="btn primary" data-close>閉じる</button></div>`);
  on('[data-close]', closeSheet);
}

// ---------- 戦闘の結果（両軍の兵数バーが減っていく） ----------
function showBattle(b, next) {
  const A = game.factions[b.attacker], to = game.cities[b.to], from = game.cities[b.from];
  if (b.outcome === 'join') {
    openSheet(`<h3>${esc(to.name)}に入城</h3><p class="report">${esc(from.name)}から来た部隊が、味方の${esc(to.name)}に入った</p>
      <div class="row"><button class="btn primary" data-next>次へ</button></div>`, true);
    return on('[data-next]', next);
  }
  const D = b.defender ? game.factions[b.defender] : null;
  const { a: a0, d: d0 } = b.rounds[0];
  const max = Math.max(a0, d0, 1);
  const side = (k, fac, leader, n) => `
    <div class="side"><div class="who">${fac ? facChip(fac === A ? b.attacker : b.defender) : facChip(null)}
      <span>${k === 'a' ? '攻撃' : '守備'}・大将 ${leader ? esc(leader) : 'なし'}</span></div>
      <div class="bar"><i data-bar="${k}" style="background:${fac ? fac.color : '#888'};width:${n / max * 100}%"></i></div>
      <b data-num="${k}">${fmt(n)}</b></div>`;
  openSheet(`
    <h3>${esc(to.name)}の戦い</h3>
    <p class="lead">${esc(A.name)}が${esc(from.name)}から${esc(to.name)}に攻め込んだ</p>
    <div class="bt">${side('a', A, b.aLeader, a0)}${side('d', D, b.dLeader, d0)}</div>
    <p class="report" data-res></p>
    <div class="row"><button class="btn primary" data-next disabled>次へ</button></div>`, true);

  let i = 0;
  const tick = () => {
    if (!sheetBody.querySelector('[data-res]')) return;   // パネルが別の画面に変わった
    const r = b.rounds[i];
    for (const k of ['a', 'd']) {
      sheetBody.querySelector(`[data-bar=${k}]`).style.width = `${r[k] / max * 100}%`;
      sheetBody.querySelector(`[data-num=${k}]`).textContent = fmt(r[k]);
    }
    if (++i < b.rounds.length) return setTimeout(tick, 320);
    sheetBody.querySelector('[data-res]').innerHTML = battleText(b, A, D, to);
    sheetBody.querySelector('[data-next]').disabled = false;
  };
  setTimeout(tick, 400);
  on('[data-next]', next);
}

function battleText(b, A, D, to) {
  const meAtk = b.attacker === game.player;
  const lines = [];
  if (b.outcome === 'capture') {
    lines.push(meAtk ? `<b>${esc(to.name)}を占領した！</b>` : `<b class="warn">${esc(to.name)}を${esc(A.name)}に奪われた</b>`);
    for (const f of b.fled ?? []) lines.push(f.captured ? (meAtk ? `${esc(f.name)}を捕らえた` : `<span class="warn">${esc(f.name)}が捕らえられた</span>`) : `${esc(f.name)}は${esc(f.to)}へ逃れた`);
    for (const n of b.freed ?? []) lines.push(meAtk ? `捕らわれていた${esc(n)}を救い出した` : `${esc(n)}は${esc(A.name)}に戻った`);
    if (b.destroyed) lines.push(`<b>${esc(game.factions[b.destroyed].name)}は滅亡した</b>`);
  } else if (b.outcome === 'rout') {
    lines.push(meAtk ? '<b class="warn">攻撃部隊は全滅した</b>' : `<b>${esc(to.name)}を守りきった！敵部隊は全滅</b>`);
  } else {
    lines.push(meAtk ? '<b class="warn">攻めきれず撤退した</b>' : `<b>${esc(to.name)}を守りきった！</b>`);
  }
  if (b.advisor) {
    const fac = b.advisor.side === 'a' ? A : D;
    lines.push(`${esc(fac.name)}の軍師 ${esc(b.advisor.name)}の策が冴えた`);
  }
  lines.push(`損害　${esc(A.name)} −${fmt(b.lostA)}／${D ? esc(D.name) : '守備兵'} −${fmt(b.lostD)}`);
  return lines.join('<br>');
}

// ---------- 天下統一・滅亡 ----------
function showEnd(kind) {
  const fac = game.factions[game.player];
  openSheet(kind === 'win'
    ? `<h3>天下統一</h3><p class="report">${game.year}年、${esc(game.officers[fac.ruler].name)}は全土を平定した。</p>
       <div class="row"><button class="btn primary" data-title>タイトルへ</button></div>`
    : `<h3>滅亡</h3><p class="report">${esc(fac.name)}はすべての都市を失った。</p>
       <div class="row"><button class="btn primary" data-title>タイトルへ</button></div>`, true);
  on('[data-title]', () => { closeSheet(); renderTitle(); show('scr-title'); });
}
