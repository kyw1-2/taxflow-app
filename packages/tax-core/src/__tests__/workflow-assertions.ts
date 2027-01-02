import { expect } from "vitest";
import type { Book,PersonalBook } from "../index";
import { auditData } from "../../../../services/api/src/workflows/audit";

type Ledger=Book|PersonalBook;
function withoutAudit(book:Ledger){
  const {workflow,...rest}=book;
  if(!workflow)return rest;
  const {audit: _audit,...features}=workflow;
  return Object.keys(features).length===1?rest:{...rest,workflow:features};
}
/** Undo must restore all existing ledger and feature data exactly.
 * The only independently surviving state is the new bounded change history. */
export function expectUndoWithHistory(before:Ledger,after:Ledger){
  expect(withoutAudit(after)).toEqual(withoutAudit(before));
  const old=auditData(before),now=auditData(after),event=now.events.at(-1)!;
  expect(now.discarded).toBe(old.discarded);
  expect(now.events.slice(0,old.events.length)).toEqual(old.events);
  expect(now.events.length).toBeGreaterThan(old.events.length);
  expect(event.kind).toBe("undo");
  expect(event.after).toEqual({docs:before.docs.length,rows:"entries" in before?before.entries.length:before.pays.length+before.items.length});
  if(old.events.length)expect(event.afterDigest).toBe(old.events.at(-1)!.afterDigest);
  expect(event.beforeDigest).toBe(now.events.at(-2)!.afterDigest);
}
