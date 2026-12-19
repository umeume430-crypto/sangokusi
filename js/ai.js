// CPU勢力の思考：ターン終了時、プレイヤー以外の勢力が都市ごとに1つ命令を出す
// 優先順：出陣（数か月に1回）→ 登用・褒美 → 後方から前線へ輸送 → 徴兵 → 訓練 → 内政

import { citiesOf, officersIn } from './data.js';
import { COMMANDS, blocked, execute, enemyNeighbors, ownNeighbors, recruitAmount, marchFood, MAX_MARCH_OFFICERS,
  hireTargets, hireChance, rewardable, REWARD_GOLD } from './commands.js';
import { unitPower, guardRate, strategy } from './battle.js';
import { LIMIT } from './rules.js';

const CMD = Object.fromEntries(COMMANDS.map(c => [c.id, c]));

// 難易度ごとの性格
const STYLE = {
  // ratio: 攻める目安（自軍の強さ÷敵の強さ）  vsPlayer: プレイヤーを攻めるときは ratio にこれを掛ける
  // grace: プレイヤーを攻めない月数  rest: 一度攻めたら休む月数  chance: 条件がそろったとき攻める確率
  easy:   { ratio: 1.9, vsPlayer: 1.5, grace: 12, rest: 5, chance: 0.4 },
  normal: { ratio: 1.6, vsPlayer: 1.2, grace: 9,  rest: 3, chance: 0.5 },
  hard:   { ratio: 1.35, vsPlayer: 1.0, grace: 5, rest: 2, chance: 0.7 },
};

// 都市の兵の強さ（兵数 × 武将の強さ × 訓練）
const strength = (troops, power, training) => troops * power * (0.5 + training / 100);

// 都市にいて命令できる武将
const freeOfficers = (game, city) =>
  officersIn(game, city.id).filter(o => o.faction === city.owner && o.status === 'normal');

const best = (offs, stat) => [...offs].sort((a, b) => b[stat] - a[stat])[0];

// 前線の都市が守りに残す兵（攻め先以外で隣にいる敵の最大兵数の半分、最低3000）
function garrison(game, city, exceptId = null) {
  const enemies = enemyNeighbors(game, city).filter(e => e.id !== exceptId && e.owner);
  if (!enemies.length) return enemyNeighbors(game, city).length ? 3000 : 0;
  return Math.max(3000, Math.floor(Math.max(...enemies.map(e => e.troops)) * 0.5));
}

// 1年間の兵糧の増減（秋の収穫 − 毎月の消費×12）
const foodBalance = city => city.farm * 30 - Math.ceil(city.troops / 20) * 12;

// ゲーム開始からの月数
const elapsed = game => (game.year - game.startYear) * 12 + (game.month - game.startMonth);

export function runCpu(game) {
  const style = STYLE[game.difficulty] ?? STYLE.normal;
  for (const fid of Object.keys(game.factions)) {
    if (fid === game.player || !game.factions[fid].alive) continue;
    const fac = game.factions[fid];
    // 前に攻めてから rest か月たっていて、運が向いたら、今月は攻める気になる
    let wantWar = elapsed(game) - (fac.lastWar ?? -99) > style.rest && Math.random() < style.chance;
    // 兵の多い都市から順に考える（攻める力のある都市を優先する）
    const cities = citiesOf(game, fid).sort((a, b) => b.troops - a.troops);
    for (const city of cities) {
      if (game.acted[city.id]) continue;
      const offs = freeOfficers(game, city);
      if (!offs.length) continue;
      if (wantWar && tryMarch(game, city, offs, style)) { wantWar = false; fac.lastWar = elapsed(game); continue; }
      if (tryPeople(game, city, offs)) continue;
      if (tryTransport(game, city, offs)) continue;
      develop(game, city, offs);
    }
  }
}

// 出陣：勝てそうな隣の都市があれば攻める
function tryMarch(game, city, offs, style) {
  const canHitPlayer = elapsed(game) >= style.grace;
  const targets = enemyNeighbors(game, city).filter(t => t.owner !== game.player || canHitPlayer);
  if (!targets.length || blocked(game, CMD.march, city)) return false;

  // 武将は統率の高い順に最大5人。1人は守りに残す（1人しかいなければ全員出る）
  const sorted = [...offs].sort((a, b) => b.lead - a.lead);
  const go = sorted.slice(0, Math.min(MAX_MARCH_OFFICERS, Math.max(1, sorted.length - 1)));
  const A = unitPower(go);

  // 攻め先ごとに、守りの兵を残して出せる兵を計算し、いちばん余裕のある相手を選ぶ
  let pick = null, bestRatio = 0, send = 0;
  for (const t of targets) {
    const keepBack = Math.max(garrison(game, city, t.id), Math.floor(city.troops * 0.15));
    const troops = Math.min(city.troops - keepBack, city.food * 5);
    if (troops < 3000) continue;
    const D = unitPower(officersIn(game, t.id).filter(o => o.faction === t.owner && o.status === 'normal'));
    const def = strength(t.troops, D.power, t.training) / (1 - guardRate(t.defense));
    // 必要な倍率で割った「余裕」で比べる（プレイヤー相手は余裕が小さく見える）
    const r = strength(troops, A.power, city.training) / Math.max(def, 1) * strategy(A.int, D.int) ** 2
      / (style.ratio * (t.owner === game.player ? style.vsPlayer : 1));
    if (r > bestRatio) { bestRatio = r; pick = t; send = troops; }
  }
  if (!pick || bestRatio < 1) return false;

  execute(game, CMD.march, city, go[0], { to: pick.id, officers: go.map(o => o.id), troops: send });
  return true;
}

// 人事：見込みのある登用相手がいれば誘い、忠誠の低い武将がいれば褒美を与える
function tryPeople(game, city, offs) {
  if (!blocked(game, CMD.hire, city)) {
    const by = [...offs].sort((a, b) => hireChance(game, b, hireTargets(game, city)[0]) - hireChance(game, a, hireTargets(game, city)[0]))[0];
    const t = hireTargets(game, city).sort((a, b) => (b.lead + b.int) - (a.lead + a.int))
      .find(t => t.visits || hireChance(game, by, t) >= 0.25);
    if (t) { execute(game, CMD.hire, city, by, { target: t.id }); return true; }
  }
  const low = rewardable(game, city).filter(o => o.loyalty < 50).sort((a, b) => a.loyalty - b.loyalty)[0];
  if (low && city.gold >= REWARD_GOLD + 300) { execute(game, CMD.reward, city, low); return true; }
  return false;
}

// 輸送：敵に接していない後方の都市は、兵と兵糧を前線の味方へ送る
function tryTransport(game, city, offs) {
  if (enemyNeighbors(game, city).length) return false;
  const front = ownNeighbors(game, city).filter(n => enemyNeighbors(game, n).length);
  // 隣に前線がなければ、より前線に近い味方へ（前線までの距離が短い隣）
  const dest = front.sort((a, b) => a.troops - b.troops)[0] ?? closerToFront(game, city);
  // 前線がすでに十分な兵を持っていれば送らない（1か所に兵が集まりすぎないように）
  if (!dest || dest.troops > 120000) return false;
  const troops = Math.max(0, city.troops - 2000);
  const food = Math.max(0, city.food - Math.ceil(city.troops / 20) * 6 - 10000);
  // 兵が少なくても、兵糧が5万を超えて余っていれば送る
  if (troops < 3000 && food < 50000) return false;
  execute(game, CMD.transport, city, best(offs, 'lead'), { to: dest.id, gold: 0, food: Math.min(food, LIMIT.food - dest.food), troops: troops >= 3000 ? troops : 0 });
  return true;
}

// 前線（敵に接する都市）までの距離が自分より短い、隣の味方の都市
function closerToFront(game, city) {
  const dist = {};
  const queue = citiesOf(game, city.owner).filter(c => enemyNeighbors(game, c).length);
  for (const c of queue) dist[c.id] = 0;
  for (let i = 0; i < queue.length; i++) {
    for (const n of ownNeighbors(game, queue[i])) {
      if (dist[n.id] === undefined) { dist[n.id] = dist[queue[i].id] + 1; queue.push(n); }
    }
  }
  if (dist[city.id] === undefined) return null;
  return ownNeighbors(game, city).find(n => dist[n.id] < dist[city.id]) ?? null;
}

// 出陣も輸送もしないときの命令：足りないものを補う
function develop(game, city, offs) {
  const front = enemyNeighbors(game, city).length > 0;
  const tryCmd = (id, stat) => {
    const cmd = CMD[id];
    if (blocked(game, cmd, city)) return false;
    execute(game, cmd, city, best(offs, stat ?? cmd.stat ?? cmd.sortBy));
    return true;
  };

  // 兵糧が尽きそうなら、兵を増やさず商業・開墾へ
  const foodMonths = city.food / Math.max(1, Math.ceil(city.troops / 20));
  if (city.order < 40 && city.food > 20000 && tryCmd('alms')) return;
  // 1年の兵糧が赤字で、蓄えが1年半もたないなら、まず開墾
  if (foodBalance(city) < 0 && foodMonths < 18 && tryCmd('farm')) return;
  if (front && foodMonths > 12 && foodBalance(city) > -10000 && city.troops < garrison(game, city) * 2.5 && recruitAmount(city) >= 1000 && tryCmd('recruit')) return;
  if (front && city.training < 75 && city.troops > 5000 && tryCmd('train')) return;
  if (front && city.defense < 500 && Math.random() < 0.4 && tryCmd('wall')) return;
  // 農業と商業の低い方を上げる
  const order = city.farm < city.commerce ? ['farm', 'commerce'] : ['commerce', 'farm'];
  for (const id of order) if (tryCmd(id)) return;
  if (city.training < 90) tryCmd('train');
}
