import { expect, it, vi } from "vitest";
import { corpusLoader } from "../../../../services/api/src/corpus-loader";
it("법령 파일 일시 오류는 부하를 반복하지 않고 복구 후 다시 읽는다", async () => {
  let now=100;
  const read=vi.fn<() => Promise<{version:number}>>()
    .mockRejectedValueOnce(Error("temporary")).mockResolvedValueOnce({version:2});
  const load=corpusLoader(read,()=>now,30);
  expect(await Promise.all([load(),load()])).toEqual([null,null]);
  now=129; expect(await load()).toBeNull(); expect(read).toHaveBeenCalledTimes(1);
  now=130; const [a,b]=await Promise.all([load(),load()]);
  expect(a).toBe(b); expect(a?.version).toBe(2);
  now=1000; expect(await load()).toBe(a); expect(read).toHaveBeenCalledTimes(2);
});
