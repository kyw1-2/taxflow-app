/** 영·일·이·삼·사·오·육·칠·팔·구로 읽었을 때의 받침 번호. 0은 받침 없음, 8은 ㄹ. */
const DIGIT = [21, 8, 0, 16, 0, 0, 1, 8, 8, 0];
type Pair = "은는" | "이가" | "을를" | "으로";

/** 낱말 끝소리에 맞는 조사만 준다. 따옴표와 끝의 괄호는 읽지 않는 것으로 본다. */
export function josa(word: string, pair: Pair): string {
  const last = word.replace(/\([^()]*\)\s*$/, "").replace(/[^가-힣0-9A-Za-z]+$/, "").at(-1) ?? "";
  const end = last >= "가" && last <= "힣" ? (last.charCodeAt(0) - 0xac00) % 28 : DIGIT[Number(last || NaN)] ?? 0;
  if (pair === "으로") return end && end !== 8 ? "으로" : "로";
  return end ? pair[0]! : pair[1]!;
}
