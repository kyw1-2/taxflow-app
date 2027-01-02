import type { FastifyRequest, FastifyReply } from "fastify";
import type { Workspace } from "../store";

/** Only the server supplies this context. Mutations execute inside the existing
 * per-visitor queue and compare the complete selected ledger revision. */
export interface WorkflowContext {
  read(request:FastifyRequest,reply:FastifyReply):Promise<Workspace>;
  write(request:FastifyRequest,reply:FastifyReply,revision:string,work:(ws:Workspace)=>Promise<void>|void):Promise<unknown>;
  visitor(request:FastifyRequest,reply:FastifyReply):string|null;
  revision(ws:Workspace):string;
  pin(request:FastifyRequest,reply:FastifyReply,select:(ws:Workspace)=>Iterable<string>):Promise<{workspace:Workspace;release:()=>Promise<void>}>;
  fail(message:string,status?:number):never;
}
