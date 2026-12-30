import { execFileSync } from "node:child_process";
import { utimes, writeFile } from "node:fs/promises";

// 합성 다운로드의 메타데이터만 만든다. 실제 사이트에 요청하지 않는다.
export async function downloadFixture(file, data, url, writing = false) {
  await writeFile(file, data);
  if (url && process.platform === "darwin") {
    const plist = `<?xml version="1.0"?><plist version="1.0"><array><string>${url}</string></array></plist>`;
    const binary = execFileSync("/usr/bin/plutil", ["-convert", "binary1", "-o", "-", "-"], { input: plist });
    execFileSync("/usr/bin/xattr", ["-wx", "com.apple.metadata:kMDItemWhereFroms", binary.toString("hex"), file]);
  }
  if (url && process.platform === "win32") await writeFile(file + ":Zone.Identifier", "[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=" + url);
  if (!writing) {
    const finished = new Date(Date.now() - 5000);
    await utimes(file, finished, finished);
  }
}
