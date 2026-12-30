// node --import tsx. 실제 사용 폴더와 분리된 루프백 서버만 사용한다.
import { fork } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";

if (process.env.TAXFLOW_LOCAL_FIXTURE === "1" && process.send) {
  const { buildServer } = await import("../../../../services/api/src/server.ts");
  const app = await buildServer();
  const url = await app.listen({port:0, host:"127.0.0.1"});
  process.on("disconnect", async () => { await app.close(); process.exit(0); });
  process.on("message", () => process.send({rss:process.resourceUsage().maxRSS}));
  process.send({url});
}

export async function localApi({shared=false, initial, hometax, env={}}={}) {
  const dir = await mkdtemp(path.join(process.cwd(),".http-test-"));
  if (hometax) await writeFile(path.join(dir,"hometax.json"),hometax);
  if (initial) await writeFile(path.join(dir,"workspace.json"),JSON.stringify(initial));
  const child = fork(fileURLToPath(import.meta.url),[],{
    execArgv:["--import","tsx"], stdio:["ignore","ignore","inherit","ipc"],
    env:{PATH:process.env.PATH, TMPDIR:dir, TEMP:dir, TMP:dir, TAXFLOW_DATA_DIR:dir, TAXFLOW_WEB_DIST:path.join(dir,"empty"),
      TAXFLOW_SHARED:shared?"1":"0", TAXFLOW_NO_AUTOSTART:"1", TAXFLOW_LOCAL_FIXTURE:"1", LOG_LEVEL:"silent", ...env}
  });
  const stop = async () => {
    if (child.connected) child.disconnect();
    if (child.exitCode===null && !child.signalCode) await once(child,"exit");
    await rm(dir,{recursive:true,force:true});
  };
  try {
    const [{url}] = await once(child,"message",{signal:AbortSignal.timeout(10000)});
    const client = (visitor=0) => async (route,body,method=body===undefined?"GET":"POST") => {
      const headers = {};
      if (shared) headers.cookie = "tf_box="+visitor.toString(16).padStart(48,"0");
      if (body && !(body instanceof FormData)) {
        headers["content-type"]="application/json";
        body = JSON.stringify(body);
      }
      return fetch(url+"/api/"+route,{method,body,headers,signal:AbortSignal.timeout(55000)});
    };
    return {client,url,stop,dir,peak:async()=>{
      child.send("peak");
      return (await once(child,"message"))[0].rss/1024;
    }};
  } catch(error) { await stop(); throw error; }
}
