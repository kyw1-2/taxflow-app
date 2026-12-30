import { crc32, inflateRaw } from "node:zlib";
import { promisify } from "node:util";

const expand = promisify(inflateRaw);
export const FILE_BYTES = 25 * 1024 * 1024;
export class ArchiveError extends Error {}
const invalid = () => new ArchiveError("ZIP이 손상됐거나 지원하지 않는 형식이에요.");
const utf8 = new TextDecoder("utf-8",{fatal:true});
const korean = new TextDecoder("euc-kr",{fatal:true});
function filename(bytes: Buffer, flags: number) {
  try { return utf8.decode(bytes).normalize("NFC"); }
  catch {
    if (flags & 0x800) throw invalid();
    try { return korean.decode(bytes).normalize("NFC"); } catch { throw invalid(); }
  }
}
export interface Member {
  name: string;
  size: number;
  read(): Promise<Buffer>;
}

// 파일 이름은 표시용으로만 쓴다. 압축을 디스크 경로에 풀지 않는다.
/** backup은 장부 백업을 읽을 때만 주는 전체 크기 한도(바이트)다. */
export function members(data: Buffer, backup = 0): Member[] {
  const footer = data.lastIndexOf(Buffer.from("504b0506","hex"));
  if (footer < 0 || footer+22 > data.length || footer+22+data.readUInt16LE(footer+20) !== data.length ||
      data.readUInt32LE(footer+4) !== 0) throw invalid();
  const count = data.readUInt16LE(footer+10);
  const start = data.readUInt32LE(footer+16);
  if (count > (backup ? 9_000 : 512) || start+data.readUInt32LE(footer+12) !== footer) throw invalid();
  const files: Member[] = [];
  let remaining = backup || 128*1024*1024;
  let pos = start;
  for (let i=0; i<count; i++) {
    if (pos+46>footer || data.readUInt32LE(pos)!==0x02014b50) throw invalid();
    const flags = data.readUInt16LE(pos+8);
    const method = data.readUInt16LE(pos+10);
    const checksum = data.readUInt32LE(pos+16);
    const packed = data.readUInt32LE(pos+20);
    const size = data.readUInt32LE(pos+24);
    const length = data.readUInt16LE(pos+28);
    const mode = data.readUInt16LE(pos+40) & 0xf000;
    const local = data.readUInt32LE(pos+42);
    const raw = data.subarray(pos+46,pos+46+length);
    pos += 46+length+data.readUInt16LE(pos+30)+data.readUInt16LE(pos+32);
    if (pos>footer || length>4096) throw invalid();
    const name = filename(raw,flags).replace(/\\/g,"/");
    const parts = name.split("/");
    const unsafe = !name || /^\/|^[A-Za-z]:|[\x00-\x1f]/.test(name) || parts.includes("..") || mode===0xa000;
    if (unsafe && backup) throw invalid();
    if (!unsafe && (name.endsWith("/") || mode===0x4000 || parts.some(p=>p==="__MACOSX" || (backup ? p.startsWith("._") || p===".DS_Store" : p.startsWith("."))))) continue;
    if (!backup && files.length>=50) throw new ArchiveError("ZIP 안에 파일이 50개를 넘어요. 나눠 올려 주세요.");
    const limit = backup && parts.at(-1)==="workspace.json" ? 32*1024*1024 : FILE_BYTES;
    const excessive = size > limit || size > remaining || (size > 1024*1024 && size > packed*300);
    if (!excessive && !unsafe) remaining -= size;
    files.push({ name, size, async read() {
      if (unsafe) throw new ArchiveError("안전하지 않은 ZIP 경로예요.");
      if (excessive) throw new ArchiveError("파일 크기나 압축 해제 한도를 넘었어요.");
      if (flags & 1) throw new ArchiveError("ZIP 자체의 암호를 풀고 다시 올려 주세요.");
      if (local+30>start || data.readUInt32LE(local)!==0x04034b50 ||
          data.readUInt16LE(local+6)!==flags || data.readUInt16LE(local+8)!==method ||
          data.readUInt16LE(local+26)!==length || !data.subarray(local+30,local+30+length).equals(raw)) throw invalid();
      const from = local+30+length+data.readUInt16LE(local+28);
      if (from+packed>start || (method!==0 && method!==8)) throw invalid();
      const bytes = data.subarray(from,from+packed);
      const result = method===0 ? bytes : await expand(bytes,{maxOutputLength:size+1}).catch(()=>{throw invalid();});
      if (result.length!==size || crc32(result)!==checksum) throw invalid();
      return result;
    }});
  }
  if (pos!==footer || !files.length) throw new ArchiveError("ZIP 안에 읽을 파일이 없어요.");
  return files;
}
