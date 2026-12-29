import type { Book } from "./model";
import type { PersonalBook } from "./personal";

/** 이 사람이 신고하려면 있어야 하거나 빠진 것으로 보이는 자료 한 가지 */
export interface Material {
  id: string;
  /** 예: "9월 카드 이용내역" */
  title: string;
  /** 왜 필요하거나 왜 빠졌다고 보는지 한 문장 */
  why: string;
  /** 어디서 받는지. 예: "홈택스 → 계산서·영수증·카드 → ..." */
  how: string;
  state: "done" | "missing" | "maybe";
  /** 해당 없다고 답한 것. "해당 없음"을 누르면 다시 나오지 않는다. */
  skippable: boolean;
}

/** 사업자 장부에서 올린 자료와 빠진 자료를 고른다. */
export function businessMaterials(_book: Book, _today: string): Material[] {
  return [];
}

/** 개인 장부에서 올린 자료와 빠진 자료를 고른다. */
export function personalMaterials(_book: PersonalBook, _today: string): Material[] {
  return [];
}
