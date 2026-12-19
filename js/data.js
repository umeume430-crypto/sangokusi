// データ読み込み：dataフォルダのJSONから、ゲームの状態を組み立てる

async function getJSON(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path} を読み込めません (${res.status})`);
  return res.json();
}

export async function loadGame(scenarioId) {
  const [c, o, f, sc] = await Promise.all([
    getJSON('data/cities.json'),
    getJSON('data/officers.json'),
    getJSON('data/factions.json'),
    getJSON(`data/scenario_${scenarioId}.json`),
  ]);

  const factions = {};
  for (const fac of f.factions) {
    if (sc.factions.includes(fac.id)) factions[fac.id] = { ...fac, alive: true };
  }

  const cities = {};
  for (const city of c.cities) {
    cities[city.id] = { ...city, owner: sc.cities[city.id] ?? null };
  }

  // 武将はシナリオに配置がある者だけ登場させる
  const officers = {};
  for (const off of o.officers) {
    const p = sc.officers[off.id];
    if (!p) continue;
    officers[off.id] = {
      ...off,
      faction: p.faction ?? null,
      city: p.city,
      loyalty: p.loyalty ?? 0,
      status: p.status ?? 'normal',
      ...(p.visits ? { visits: p.visits } : {}),
    };
  }

  const game = {
    scenario: sc.id, scenarioName: sc.name,
    year: sc.year, month: sc.month,
    startYear: sc.year, startMonth: sc.month,
    player: null, difficulty: 'normal',
    acted: {},   // 今月すでに命令した都市 { 都市id: { cmd, officer } }
    armies: [],  // 今月出陣した部隊。ターン終了時に戦闘を解決する
    factions, cities, officers, events: sc.events ?? [],
  };
  validate(game);
  return game;
}

// データの書き間違いを見つけるための確認（コンソールに警告を出す）
function validate(game) {
  const { cities, officers, factions } = game;
  for (const city of Object.values(cities)) {
    for (const n of city.neighbors) {
      if (!cities[n]) console.warn(`${city.name}: 隣接都市 ${n} が存在しない`);
      else if (!cities[n].neighbors.includes(city.id)) console.warn(`${city.name} → ${cities[n].name} の隣接が片方向のみ`);
    }
    if (city.owner && !factions[city.owner]) console.warn(`${city.name}: 勢力 ${city.owner} が存在しない`);
  }
  for (const off of Object.values(officers)) {
    if (!cities[off.city]) console.warn(`${off.name}: 所在 ${off.city} が存在しない`);
    if (off.faction && !factions[off.faction]) console.warn(`${off.name}: 勢力 ${off.faction} が存在しない`);
  }
  for (const fac of Object.values(factions)) {
    if (!officers[fac.ruler]) console.warn(`${fac.name}: 君主 ${fac.ruler} が存在しない`);
  }
}

// よく使う集計
export const citiesOf = (game, fid) => Object.values(game.cities).filter(c => c.owner === fid);
export const officersIn = (game, cid) => Object.values(game.officers).filter(o => o.city === cid);
export const isRuler = (game, off) => off.faction && game.factions[off.faction]?.ruler === off.id;
