import { createHash } from "node:crypto";
import type { Book, PersonalBook, WorkflowState } from "@taxflow/tax-core";
import type { Workspace } from "../store";
import { z } from "zod";

export const digest=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const hashBytes=(value:Buffer)=>createHash("sha256").update(value).digest("hex");
export const hashShape=z.string().regex(/^[a-f0-9]{64}$/);
export const revisionShape=hashShape;
export const workflowId=z.string().uuid();
export const workflowDate=z.iso.date().regex(/^20/);
export const workflowMoney=z.number().int().min(0).max(1_000_000_000_000);
export const workflowText=z.string().trim().min(1).max(120);
export type WorkflowBook=Book|PersonalBook;
export const activeBook=(ws:Workspace)=>ws.mode ? ws[ws.mode]:null;
export const workflowState=(book:WorkflowBook):WorkflowState=>book.workflow??(book.workflow={version:1});
export const revision=(ws:Workspace)=>digest({mode:ws.mode,book:activeBook(ws)});
export const workspaceRevision=(ws:Workspace)=>digest({mode:ws.mode,business:ws.business,personal:ws.personal});
export const commonEnvelope=z.strictObject({version:z.literal(1),evidence:z.unknown().optional(),planning:z.unknown().optional(),filing:z.unknown().optional(),settlement:z.unknown().optional(),audit:z.unknown().optional()});
export function workflowRows(book:WorkflowBook) {return "entries" in book?book.entries:[...book.pays,...book.items];}
export function bookPeriod(book:WorkflowBook){return "period" in book?`${book.period.year}-${book.period.half}`:String(book.year);}
export function sourceHash(book:WorkflowBook,hash:string){return book.docs.find(d=>typeof d.sha256==="string"&&d.sha256.toLowerCase()===hash);}
export function requireHash(book:WorkflowBook,hash:string){if(!sourceHash(book,hash))throw new Error("연결한 원본을 현재 장부에서 찾지 못했어요.");}
