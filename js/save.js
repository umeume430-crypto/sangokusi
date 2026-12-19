// セーブ・ロード：ブラウザの localStorage に1つだけ保存する
// （同じブラウザ・同じアドレス http://localhost:8000 で開いたときだけ読み込める）

const KEY = 'mini-sangokushi-save';
const VERSION = 1;   // セーブの形を変えたら上げる。違う版のセーブは読み込まない

export function saveGame(game) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ version: VERSION, savedAt: Date.now(), game }));
    return true;
  } catch (err) {
    console.error('セーブできません', err);
    return false;
  }
}

// 返り値：{ savedAt, game } または null（セーブがない・壊れている・版が違う）
export function loadSave() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY));
    if (!data || data.version !== VERSION || !data.game?.player) return null;
    return data;
  } catch {
    return null;
  }
}

export function deleteSave() {
  try { localStorage.removeItem(KEY); } catch { /* 消せなくても困らない */ }
}
