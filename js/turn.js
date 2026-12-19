// ターン進行：月を進め、月初処理（収入・兵糧の消費）を行う

import { cap } from './rules.js';
import { resolveBattles } from './battle.js';
import { citiesOf, isRuler } from './data.js';
import { runCpu } from './ai.js';

const CPU_INCOME = { easy: 0.8, normal: 1, hard: 1.2 };
const HARVEST_MONTH = 9;

// ターン終了：CPU勢力が命令を出し、戦闘を解決し、翌月に進めて月初処理を行う
// 返り値 { battles: 戦闘結果の一覧, report: プレイヤー勢力の月初報告, end: 'win' | 'lose' | null }
export function endTurn(game) {
  runCpu(game);
  const battles = resolveBattles(game);
  const mine = citiesOf(game, game.player).length;
  const end = mine === 0 ? 'lose' : mine === Object.keys(game.cities).length ? 'win' : null;
  game.month++;
  if (game.month > 12) { game.month = 1; game.year++; }
  game.acted = {};
  const report = monthStart(game);
  report.left = desert(game);
  return { battles, report, end };
}

// 忠誠が40未満の武将は、低いほど出奔しやすい（その都市で在野になる）。捕虜の忠誠も薄れる
// 返り値：プレイヤー勢力から去った武将の名前
function desert(game) {
  const left = [];
  for (const o of Object.values(game.officers)) {
    // 捕虜は月日がたつほど元の勢力への忠誠が薄れ、登用しやすくなる
    if (o.status === 'captive') { o.loyalty = Math.max(0, o.loyalty - 4); continue; }
    if (!o.faction || o.status !== 'normal' || isRuler(game, o) || o.loyalty >= 40) continue;
    if (Math.random() < (40 - o.loyalty) / 100) {
      if (o.faction === game.player) left.push(o.name);
      Object.assign(o, { faction: null, status: 'free', loyalty: 0 });
    }
  }
  return left;
}

function monthStart(game) {
  const report = { year: game.year, month: game.month, gold: 0, foodIn: 0, foodOut: 0, deserted: [] };
  for (const c of Object.values(game.cities)) {
    if (!c.owner) continue;
    const mine = c.owner === game.player;
    const mul = mine ? 1 : CPU_INCOME[game.difficulty];

    // 収入（上限で切り捨てた分は報告に含めない）
    const g0 = c.gold;
    c.gold = cap('gold', c.gold + Math.floor(c.commerce * 2 * mul));
    const gold = c.gold - g0;
    let foodIn = 0;
    if (game.month === HARVEST_MONTH) {
      const f0 = c.food;
      c.food = cap('food', c.food + Math.floor(c.farm * 30 * mul));
      foodIn = c.food - f0;
    }

    // 兵糧の消費。足りなければ兵士の10%が逃亡
    const upkeep = Math.ceil(c.troops / 20);
    const eaten = Math.min(upkeep, c.food);
    let lost = 0;
    c.food -= eaten;
    if (eaten < upkeep) { lost = Math.floor(c.troops * 0.1); c.troops -= lost; }

    if (mine) {
      report.gold += gold;
      report.foodIn += foodIn;
      report.foodOut += eaten;
      if (lost) report.deserted.push({ city: c.name, lost });
    }
  }
  return report;
}
