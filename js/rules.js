// ゲーム全体で使う上限値と小さな計算

export const LIMIT = { gold: 99999, food: 999999, troops: 300000, farm: 999, commerce: 999, defense: 999, order: 100, training: 100 };

export const cap = (key, v) => Math.max(0, Math.min(LIMIT[key] ?? Infinity, v));

// 都市に兵を加える。訓練は兵数で重みをつけた平均になる
export function addTroops(city, n, training) {
  if (n <= 0) return;
  city.training = Math.round((city.troops * city.training + n * training) / (city.troops + n));
  city.troops = cap('troops', city.troops + n);
}
