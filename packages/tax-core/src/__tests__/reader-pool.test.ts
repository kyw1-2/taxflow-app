import { it, expect, vi } from "vitest";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { readDocument, closeOcr } from "../../../../services/api/src/read";

it("같은 방문자만 재사용하고 시간 초과·유휴 시 종료", async () => {
  const dir = await mkdtemp(path.join(process.cwd(),".reader-"));
  vi.stubEnv("TMPDIR",dir);
  const jobs = async () => (await readdir(dir)).filter(x => x.startsWith("taxflow-reader-"));
  const read = (owner: string, timeoutMs = 5000) => readDocument(Buffer.from(owner+",123"),"x.csv",{owner,timeoutMs});
  try {
    const result = await read("one");
    const first = await jobs();
    expect(first.length).toBe(1);
    expect(await read("one")).toEqual(result);
    expect(await jobs()).toEqual(first);
    expect(await read("two")).not.toEqual(result);
    expect((await jobs()).length).toBe(2);
    await expect(read("three",1)).rejects.toThrow(/시간/);
    expect(await read("two")).toMatchObject({sheets:[[["two","123"]]]});
    vi.useFakeTimers({ toFake: ["setTimeout","clearTimeout"] });
    await read("two");
    await vi.advanceTimersByTimeAsync(13000);
    vi.useRealTimers();
    await vi.waitFor(async () => expect(await jobs()).toEqual([]));
  } finally {
    vi.useRealTimers();
    await closeOcr();
    vi.unstubAllEnvs();
    await rm(dir,{recursive:true,force:true});
  }
});
