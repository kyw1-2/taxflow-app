/** 조문의 한 줄. 0은 항(①)과 본문, 1은 호(1.), 2는 목(가.), 3은 그 아래(1)). */
export interface LawLine { level: 0 | 1 | 2 | 3; text: string }

// ‘하’ 다음은 ‘거, 너, …’로 이어진다.
const MOK = [..."가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허고노도로모보소오조초코토포호"];
const FIRST_PARAGRAPH = "①".charCodeAt(0);

/** 언제 고쳤는지 적은 표시(<개정 …>, [본조신설 …])를 뺀다. 원문은 국가법령정보센터에서 본다. */
export function withoutHistory(text: string): string {
  return text
    .replace(/<(?:개정|신설|삭제)[^<>]*>|<\s*\d{4}\.[^<>]*>/g, "")
    .replace(/\[(?:본조신설|전문개정|제목개정|종전)[^[\]]*(?:\]|$)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 한 덩어리로 받은 조문을 항·호·목마다 나눈다.
 * 번호가 차례대로 이어질 때만 나눈다. ‘2026. 7. 1.’ 같은 날짜나 ‘제1호 가목’은 그대로 둔다.
 */
export function lawLines(text: string): LawLine[] {
  const source = withoutHistory(text);
  const lines: LawLine[] = [];
  let start = 0;
  let level: LawLine["level"] = 0;
  let paragraph = 0;
  let item = 0;
  let mok = 0;
  let sub = 0;
  const cut = (at: number, next: LawLine["level"]) => {
    const part = source.slice(start, at).trim();
    if (part) lines.push({ level, text: part });
    start = at;
    level = next;
  };
  for (const mark of source.matchAll(/[①-⑳]|(?<=^|\s)(\d{1,2})(?:의\d{1,2})?\. (?!\d{1,2}\.)|(?<=^|\s)([가-호])\. |(?<=^|\s)(\d{1,2})\) /g)) {
    if (mark[1]) {
      const number = Number(mark[1]);
      if (number !== item + 1 && !(number === item && mark[0].includes("의"))) continue;
      item = number;
      mok = sub = 0;
      cut(mark.index, 1);
    } else if (mark[2]) {
      if (mark[2] !== MOK[mok]) continue;
      mok++;
      sub = 0;
      cut(mark.index, 2);
    } else if (mark[3]) {
      if (Number(mark[3]) !== sub + 1) continue;
      sub++;
      cut(mark.index, 3);
    } else {
      const number = mark[0].charCodeAt(0) - FIRST_PARAGRAPH + 1;
      if (number !== paragraph + 1) continue;
      paragraph = number;
      item = mok = sub = 0;
      cut(mark.index, 0);
    }
  }
  cut(source.length, 0);
  return lines;
}

/** 글을 찾은 말과 나머지로 나눈다. 홀수 번째가 찾은 말이다. */
export function splitWords(text: string, words: string[]): string[] {
  const found = [...new Set(words.filter(word => word.length > 1))].sort((a, b) => b.length - a.length)
    .map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return found.length ? text.split(new RegExp(`(${found.join("|")})`, "gi")) : [text];
}
