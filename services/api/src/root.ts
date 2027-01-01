import path from "node:path";

export const REPO_ROOT = process.env.TAXFLOW_ROOT
  ? path.resolve(process.env.TAXFLOW_ROOT)
  : path.resolve(import.meta.dirname, "../../..");
