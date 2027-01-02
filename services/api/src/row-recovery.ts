type Link = {id:string;docIds:readonly string[]};
type Positions = {id:string;rowIds?:unknown;removed?:unknown};

/** Restore positions are ordered occurrences, not a set of transaction IDs. */
export function recoveryPositions(doc:Positions, rows:ReadonlyMap<string,Link>): number[] | null {
  const ids=doc.rowIds, raw=doc.removed;
  if (ids !== undefined && (!Array.isArray(ids) || ids.some(id=>typeof id!=="string" || !/^[\w-]{1,80}$/.test(id)))) return null;
  if (raw !== undefined && (!Array.isArray(raw) || raw.some(i=>!Number.isSafeInteger(i) || i<0 || !Array.isArray(ids) || i>=ids.length))) return null;
  const removed=new Set<number>((raw as number[]|undefined)??[]);
  if (!Array.isArray(ids)) return [];
  const deletedIds=new Set([...removed].map(i=>ids[i]));
  for (const [index,id] of ids.entries()) {
    const linked=rows.get(id)?.docIds.includes(doc.id);
    // Previous versions marked only the first occurrence of a deleted duplicate.
    if (!linked && deletedIds.has(id)) removed.add(index);
    if (removed.has(index)) {if (linked) return null;continue;}
    // No pending deletion means a legacy stale position cannot cause automatic insertion.
    // If deletion is pending, every other position must still be tied to the source.
    if (!linked && (rows.has(id) || removed.size)) return null;
  }
  return [...removed].sort((a,b)=>a-b);
}
