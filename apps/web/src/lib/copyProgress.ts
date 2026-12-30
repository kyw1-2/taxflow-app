// 앱을 오가거나 탭을 다시 열 때 이어 쓰도록 칸 번호만 저장한다. 금액·거래처는 저장하지 않는다.
const key = "taxflow.formProgress";
function read(): Record<string, number[]> {
  try { return JSON.parse(sessionStorage.getItem(key) ?? "{}") ?? {}; } catch { return {}; }
}

export function copiedCells(scope: string) {
  const cells = read()[scope];
  return Array.isArray(cells) ? cells : [];
}

export function saveCells(scope: string, cells: number[]) {
  try { sessionStorage.setItem(key, JSON.stringify({ ...read(), [scope]: cells })); } catch { /* 탭 저장이 꺼져 있으면 현재 화면에서만 표시 */ }
}

export function clearCells() {
  try { sessionStorage.removeItem(key); } catch { /* 저장 안 함 */ }
}
