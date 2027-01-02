import type { WorkflowBook } from "./state";
import { commonEnvelope } from "./state";
import { auditSchema } from "./audit";
import { filingSchema } from "./filing";
import { settlementSchema } from "./settlement";
import {taxPlanningSchema} from "./tax-planning";
import {evidenceStateSchema} from "./evidence";
import {columnMappingSchema,mappingDigest} from "./import-mapping";

/** Validate the mode-local workflow before any calculation or restore writes.
 * Missing version-1 metadata on legacy books is normal. */
export function validateWorkflowBook(book:WorkflowBook){
  for(const doc of book.docs){
    if(doc.importMapping!==undefined){
      const mapping=columnMappingSchema.parse(doc.importMapping);
      if(doc.importMappingHash!==mappingDigest(mapping)||doc.importFormatFingerprint!==undefined&&!/^[a-f0-9]{64}$/.test(doc.importFormatFingerprint))throw new Error("원본 열 해석의 해시 불일치");
    }else if(doc.importMappingHash!==undefined||doc.importFormatFingerprint!==undefined)throw new Error("원본 열 해석 누락");
  }
  if(book.workflow===undefined)return;
  const state=commonEnvelope.parse(book.workflow);
  if(state.audit!==undefined)auditSchema.parse(state.audit);
  if(state.filing!==undefined){
    const parsed=filingSchema.parse(state.filing);
    const mode="entries" in book?"business":"personal";
    if(parsed.snapshots.some(s=>s.mode!==mode))throw new Error("다른 장부의 신고 판본");
  }
  if(state.evidence!==undefined)evidenceStateSchema.parse(state.evidence);
  if(state.planning!==undefined)taxPlanningSchema.parse(state.planning);
  if(state.settlement!==undefined){if(!("entries" in book))throw new Error("사업자 정산만 지원해요.");settlementSchema.parse(state.settlement);}
}
