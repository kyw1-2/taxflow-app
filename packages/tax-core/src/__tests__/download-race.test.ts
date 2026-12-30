import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { expect, it, vi } from "vitest";

function gate() {
  let open!: () => void;
  const promise = new Promise<void>(resolve => { open = resolve; });
  return { promise, open };
}

it("받기 도중 장부를 바꿔도 이미 고른 파일이 유실되거나 개인으로 넘어가지 않는다", async () => {
  const dir = await mkdtemp(path.join(process.cwd(), ".receive-test-"));
  vi.stubEnv("TAXFLOW_DATA_DIR", dir);
  vi.stubEnv("TAXFLOW_DOWNLOADS", dir);
  vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");
  vi.stubEnv("TAXFLOW_SHARED","0");
  const downloads = await import("../../../../services/api/src/hometax");
  const { buildServer } = await import("../../../../services/api/src/server");
  const app = await buildServer();
  const held = gate(), release = gate();
  try {
    vi.spyOn(downloads, "receive").mockImplementationOnce(async function* () {
      held.open();
      await release.promise;
      yield { id:"sample", source:"hometax" as const, name:"이용내역.csv", buffer:Buffer.from("이용일,가맹점,이용금액\n2025-05-01,합성문구,11000") };
    });
    const mode = (mode: string) => app.inject({ method:"POST", url:"/api/mode",payload:{mode} }).then(r=>r.json());
    await mode("business");
    const receive = app.inject({method:"POST",url:"/api/hometax/receive"}).then(r=>r.json());
    await held.promise;
    const next = mode("personal");
    await app.inject({method:"GET",url:"/api/state"});
    release.open();
    const [response, state] = await Promise.all([receive,next]);
    expect(response.results[0]?.docId).toBeTruthy();
    expect(state.mode).toBe("personal");
    expect(state.personal.docs).toEqual([]);
    expect(state.business.docs).toHaveLength(1);
  } finally {
    release.open();
    await app.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(dir,{recursive:true,force:true});
  }
},15000);
