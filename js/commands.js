// コマンドの定義。数値は要件定義書5章の仮の値

import { cap, LIMIT, addTroops } from './rules.js';

const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const fmt = n => n.toLocaleString('ja-JP');

export const RES_NAME = { gold: '金', food: '兵糧', troops: '兵士' };
export const PARAM_NAME = { farm: '農業', commerce: '商業', defense: '防御', order: '治安', training: '訓練' };

export const TABS = [
  { id: 'domestic', name: '内政' },
  { id: 'military', name: '軍事' },
  { id: 'personnel', name: '人事' },
];

// 都市のパラメータを上げ、結果の文を返す
function raise(city, key, amount, officer, cmdName) {
  const before = city[key];
  city[key] = cap(key, before + amount);
  return `${officer.name}が${cmdName}を行い、${PARAM_NAME[key]}が ${before} → ${city[key]} になった`;
}

export const ownNeighbors = (game, c) => c.neighbors.map(id => game.cities[id]).filter(n => n.owner === c.owner);
export const enemyNeighbors = (game, c) => c.neighbors.map(id => game.cities[id]).filter(n => n.owner !== c.owner);
export const recruitAmount = c => Math.max(0, Math.min(Math.floor(c.population * 0.01 * c.order / 100), LIMIT.troops - c.troops));
export const marchFood = troops => Math.ceil(troops / 5);
export const MAX_MARCH_OFFICERS = 5;

// 都市にいて登用できる武将（在野と、この都市の捕虜）
export const hireTargets = (game, c) => Object.values(game.officers)
  .filter(o => o.city === c.id && (o.status === 'free' || o.status === 'captive'));

// 登用の成功率（0〜1）。知力・政治の高い者ほど、君主自ら行くほど、通った回数が多いほど上がる
// 捕虜は元の勢力への忠誠が高いほど断る。visits を持つ武将（諸葛亮）は、その回数目まで会えない
export function hireChance(game, by, t) {
  const fid = by.faction;
  const tries = t.tries?.[fid] ?? 0;
  if (t.visits && tries + 1 < t.visits) return 0;
  let p = (by.int + by.pol) / 200 * 0.6 + tries * 0.15;
  if (game.factions[fid]?.ruler === by.id) p += 0.2;
  if (t.visits) p += 0.5;
  if (t.status === 'captive') p -= t.loyalty / 150;
  return Math.max(0.05, Math.min(0.95, p));
}

// 褒美で上がる忠誠
export const rewardGain = o => Math.max(3, Math.round((100 - o.loyalty) / 5));
export const REWARD_GOLD = 200;

// 内政コマンドは「能力÷n＋0〜5」の形がほとんどなので共通化する
const domestic = (id, name, stat, div, target, desc, cost = { gold: 100 }, spread = 5) => ({
  id, tab: 'domestic', name, cost, stat, target, desc,
  effect: o => { const b = Math.floor(o[stat] / div); return spread ? `+${b}〜${b + spread}` : `+${b}`; },
  run: (game, c, o) => raise(c, target, Math.floor(o[stat] / div) + (spread ? rand(0, spread) : 0), o, name),
});

export const COMMANDS = [
  domestic('farm', '開墾', 'pol', 5, 'farm', '農業を上げる（秋の兵糧収入が増える）'),
  domestic('commerce', '商業', 'pol', 5, 'commerce', '商業を上げる（毎月の金収入が増える）'),
  domestic('wall', '城壁修理', 'lead', 5, 'defense', '防御を上げる（籠城戦で守りやすくなる）'),
  domestic('alms', '施し', 'pol', 10, 'order', '治安を上げる（徴兵が増え、反乱が起きにくくなる）', { food: 1000 }, 0),

  { id: 'recruit', tab: 'military', name: '徴兵', stat: null, sortBy: 'lead',
    desc: '兵士を集める（治安−5、訓練が下がる）',
    cost: c => ({ gold: Math.ceil(recruitAmount(c) / 10) }),
    check: (game, c) => recruitAmount(c) <= 0 ? '集められる兵がいない' : null,
    effect: (o, c) => `+${fmt(recruitAmount(c))}`,
    run(game, c, o) {
      const n = recruitAmount(c);
      c.population -= n;
      addTroops(c, n, 0);
      c.order = cap('order', c.order - 5);
      return `${o.name}が徴兵を行い、兵士が ${fmt(n)} 増えた（兵士 ${fmt(c.troops)}・訓練 ${c.training}）`;
    } },
  { ...domestic('train', '訓練', 'lead', 10, 'training', '訓練を上げる（戦闘で攻撃力が上がる）', {}, 0), tab: 'military' },
  { id: 'march', tab: 'military', name: '出陣', stat: 'lead', form: 'march', cost: {},
    desc: '隣の敵都市へ攻める（兵糧＝兵数÷5）',
    check: (game, c) => !enemyNeighbors(game, c).length ? '隣に敵がいない' : c.troops <= 0 ? '兵士がいない' : c.food < 1 ? '兵糧がない' : null,
    run(game, c, o, { to, officers, troops }) {
      c.troops -= troops;
      c.food -= marchFood(troops);
      for (const id of officers) game.officers[id].status = 'march';
      game.armies.push({ faction: c.owner, from: c.id, to, officers, troops, training: c.training });
      return `${o.name}ら${officers.length}人が兵 ${fmt(troops)} を率いて${game.cities[to].name}へ出陣した（戦闘はターン終了時）`;
    } },
  { id: 'transport', tab: 'military', name: '輸送', stat: null, sortBy: 'lead', form: 'transport', cost: {},
    desc: '隣の自勢力の都市へ金・兵糧・兵士を送る',
    check: (game, c) => !ownNeighbors(game, c).length ? '隣に自勢力の都市がない' : null,
    run(game, c, o, { to, gold, food, troops }) {
      const d = game.cities[to];
      c.gold -= gold; d.gold = cap('gold', d.gold + gold);
      c.food -= food; d.food = cap('food', d.food + food);
      c.troops -= troops; addTroops(d, troops, c.training);
      const what = Object.entries({ gold, food, troops }).filter(([, v]) => v > 0).map(([k, v]) => `${RES_NAME[k]} ${fmt(v)}`).join('・');
      return `${o.name}が${d.name}へ ${what} を送った`;
    } },

  { id: 'hire', tab: 'personnel', name: '登用', stat: 'int', sortBy: 'int', form: 'hire', cost: { gold: 50 },
    desc: '在野の武将や捕虜を仲間に誘う（知力・政治が高いほど成功しやすい）',
    check: (game, c) => !hireTargets(game, c).length ? '登用できる武将がいない' : null,
    run(game, c, o, { target }) {
      const t = game.officers[target];
      const ok = Math.random() < hireChance(game, o, t);
      t.tries = { ...t.tries, [o.faction]: (t.tries?.[o.faction] ?? 0) + 1 };
      if (!ok) {
        if (t.visits && t.tries[o.faction] < t.visits) return `${o.name}が${t.name}を訪ねたが、留守で会えなかった`;
        return `${o.name}が${t.name}を誘ったが、断られた`;
      }
      const was = t.status;
      Object.assign(t, { faction: o.faction, status: 'normal', loyalty: was === 'captive' ? rand(45, 65) : rand(60, 80), from: undefined, tries: {} });
      return `${t.name}が${o.name}の誘いに応じ、仲間になった！`;
    } },
  { id: 'reward', tab: 'personnel', name: '褒美', stat: null, sortBy: 'loyalty', sortAsc: true, cost: { gold: REWARD_GOLD },
    desc: '金を与えて忠誠を上げる（忠誠が40を切ると出奔することがある）',
    check: (game, c) => !rewardable(game, c).length ? '褒美を与える武将がいない' : null,
    effect: o => `+${rewardGain(o)}`,
    run(game, c, o) {
      const before = o.loyalty;
      o.loyalty = Math.min(100, o.loyalty + rewardGain(o));
      return `${o.name}に金 ${REWARD_GOLD} を与えた。忠誠が ${before} → ${o.loyalty} になった`;
    } },
  { id: 'move', tab: 'personnel', name: '移動', stat: null, sortBy: 'lead', form: 'move', cost: {},
    desc: '武将を隣の自勢力の都市へ動かす',
    check: (game, c) => !ownNeighbors(game, c).length ? '隣に自勢力の都市がない' : null,
    run(game, c, o, { to }) {
      o.city = to;
      return `${o.name}が${game.cities[to].name}へ移った`;
    } },
];

// 褒美を与えられる武将（君主と忠誠100は除く）
export const rewardable = (game, c) => Object.values(game.officers).filter(o =>
  o.city === c.id && o.faction === c.owner && o.status === 'normal' && o.loyalty < 100 && game.factions[o.faction]?.ruler !== o.id);

export const costOf = (cmd, c) => typeof cmd.cost === 'function' ? cmd.cost(c) : cmd.cost;
export const costText = cost => Object.entries(cost).map(([k, v]) => `${RES_NAME[k]}${fmt(v)}`).join('・') || '費用なし';

// 実行できない理由（できるなら null）
export function blocked(game, cmd, city) {
  for (const [k, v] of Object.entries(costOf(cmd, city))) if (city[k] < v) return `${RES_NAME[k]}が足りない`;
  if (cmd.target && city[cmd.target] >= LIMIT[cmd.target]) return `${PARAM_NAME[cmd.target]}は上限`;
  return cmd.check?.(game, city) ?? null;
}

export function execute(game, cmd, city, officer, opts = {}) {
  for (const [k, v] of Object.entries(costOf(cmd, city))) city[k] -= v;
  const msg = cmd.run(game, city, officer, opts);
  game.acted[city.id] = { cmd: cmd.id, officer: officer.id };
  return msg;
}
