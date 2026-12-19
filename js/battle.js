// 戦闘（自動モード）。要件定義書6章
// 指揮モード（フェーズ5）でも同じ damage() を使い、強さのバランスをそろえる

import { addTroops } from './rules.js';
import { citiesOf, officersIn, isRuler } from './data.js';

const MAX_ROUNDS = 10;
const LOYALTY_STEP = 3;   // 勝つと上がり、負けると下がる忠誠の量

// 部隊の強さ：武将のうち最も高い統率と武力を使う。武将がいなければ弱い守備兵として扱う
// 軍師（部隊でいちばん知力の高い武将）の知力 int は、strategy() で策の効果になる
export function unitPower(officers) {
  if (!officers.length) return { leader: null, power: 30, int: 30, advisor: null };
  const lead = Math.max(...officers.map(o => o.lead));
  const war = Math.max(...officers.map(o => o.war));
  const leader = [...officers].sort((a, b) => b.lead - a.lead)[0];
  const advisor = [...officers].sort((a, b) => b.int - a.int)[0];
  return { leader, power: lead * 0.6 + war * 0.4, int: advisor.int, advisor };
}

// 策の効果：知力の差20ごとに与えるダメージが約1割変わる（最大±25%）
// 知力99の諸葛亮と知力60の相手なら、与えるダメージ約1.2倍・受けるダメージ約0.8倍
export const strategy = (myInt, foeInt) => Math.max(0.75, Math.min(1.25, 1 + (myInt - foeInt) / 200));

// 1回の攻撃で相手に与えるダメージ（守備側の防御による軽減は呼び出し側で掛ける）
export function damage(troops, power, training) {
  return Math.round(troops * 0.1 * (power / 70) * (0.5 + training / 100) * (0.9 + Math.random() * 0.2));
}

// 都市の防御値に応じて、守備側が受けるダメージを最大50%減らす
export const guardRate = defense => Math.min(0.5, defense / 999 * 0.5);

export function resolveBattles(game) {
  const results = [];
  for (const army of game.armies) {
    if (!game.factions[army.faction]?.alive) continue;   // 同じ月のうちに滅亡した勢力の部隊
    results.push(resolve(game, army));
  }
  game.armies = [];
  return results;
}

function resolve(game, army) {
  const target = game.cities[army.to];
  const offs = army.officers.map(id => game.officers[id]);
  const base = {
    from: army.from, to: army.to, attacker: army.faction, defender: target.owner,
    mine: army.faction === game.player || target.owner === game.player,
  };

  // 同じ月に味方が先に占領していたら、そのまま入城する
  if (target.owner === army.faction) {
    enter(game, army, target, army.troops);
    return { ...base, outcome: 'join', rounds: [] };
  }

  const defOffs = officersIn(game, target.id).filter(o => o.faction === target.owner && o.status === 'normal');
  const A = unitPower(offs), D = unitPower(defOffs);
  const guard = guardRate(target.defense);
  const sA = strategy(A.int, D.int), sD = strategy(D.int, A.int);
  let a = army.troops, d = target.troops;
  const rounds = [{ a, d }];
  for (let i = 0; i < MAX_ROUNDS && a > 0 && d > 0; i++) {
    d = Math.max(0, d - Math.round(damage(a, A.power, army.training) * (1 - guard) * sA));
    if (d > 0) a = Math.max(0, a - Math.round(damage(d, D.power, target.training) * sD));
    rounds.push({ a, d });
  }
  const result = {
    ...base, rounds,
    aLeader: A.leader?.name ?? null, dLeader: D.leader?.name ?? null,
    // 策がはっきり効いた側の軍師（知力差20以上）
    advisor: sA >= 1.1 ? { side: 'a', name: A.advisor.name } : sD >= 1.1 ? { side: 'd', name: D.advisor.name } : null,
    lostA: army.troops - a, lostD: target.troops - d,
  };

  if (d <= 0 && a > 0) {
    const loser = target.owner;
    target.owner = army.faction;
    target.troops = 0;
    enter(game, army, target, a);
    result.fled = defOffs.map(o => flee(game, o, target, loser));
    result.freed = liberate(game, target, army.faction);
    shiftLoyalty(game, offs, +LOYALTY_STEP);
    shiftLoyalty(game, defOffs, -LOYALTY_STEP);
    result.outcome = 'capture';
    if (loser && !citiesOf(game, loser).length) { destroy(game, loser); result.destroyed = loser; }
  } else {
    target.troops = d;
    goHome(game, army, a);
    shiftLoyalty(game, offs, -LOYALTY_STEP);
    shiftLoyalty(game, defOffs, +LOYALTY_STEP);
    result.outcome = a <= 0 ? 'rout' : 'retreat';
  }
  return result;
}

// 部隊が都市に入る
function enter(game, army, city, troops) {
  addTroops(city, troops, army.training);
  for (const id of army.officers) Object.assign(game.officers[id], { city: city.id, status: 'normal' });
}

// 負けた・撤退した部隊が帰る。出発した都市を失っていたら、近くの自勢力の都市へ
function goHome(game, army, troops) {
  const home = game.cities[army.from];
  const dest = home.owner === army.faction ? home : refuge(game, home, army.faction);
  if (dest) return enter(game, army, dest, troops);
  for (const id of army.officers) makeFree(game.officers[id]);
}

// 逃げ先：隣の自勢力の都市 → 自勢力のどこか → なし
function refuge(game, city, faction) {
  const near = city.neighbors.map(id => game.cities[id]).find(c => c.owner === faction);
  return near ?? citiesOf(game, faction)[0] ?? null;
}

const CAPTURE_RATE = 0.3;   // 逃げ先があっても捕まる確率（君主は捕まりにくい）

// 占領された都市の武将は逃げる。捕まると捕虜、逃げ先がなければ必ず捕まる
function flee(game, o, city, faction) {
  const dest = refuge(game, city, faction);
  const rate = isRuler(game, o) ? CAPTURE_RATE / 3 : CAPTURE_RATE;
  if (!dest || Math.random() < rate) {
    Object.assign(o, { status: 'captive', from: o.faction, faction: null });
    return { name: o.name, captured: true };
  }
  o.city = dest.id;
  return { name: o.name, to: dest.name };
}

// 占領した都市にいた捕虜：自軍の武将なら解放して戻す（他勢力の捕虜はそのまま新しい持ち主の捕虜）
function liberate(game, city, faction) {
  const back = [];
  for (const o of officersIn(game, city.id)) {
    if (o.status === 'captive' && o.from === faction && game.factions[faction]?.alive) {
      Object.assign(o, { status: 'normal', faction, from: undefined });
      back.push(o.name);
    }
  }
  return back;
}

function makeFree(o) { Object.assign(o, { faction: null, status: 'free', loyalty: 0 }); }

function destroy(game, fid) {
  game.factions[fid].alive = false;
  for (const o of Object.values(game.officers)) {
    if (o.faction === fid) makeFree(o);
    if (o.status === 'captive' && o.from === fid) o.from = undefined;   // 戻る先がなくなった捕虜
  }
}

function shiftLoyalty(game, offs, n) {
  for (const o of offs) if (!isRuler(game, o)) o.loyalty = Math.max(0, Math.min(100, o.loyalty + n));
}
