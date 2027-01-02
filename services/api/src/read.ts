import { execFile, fork, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFile, stat, copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { crc32, inflateRawSync } from "node:zlib";
import * as XLSX from "xlsx";
import type { Cell } from "@taxflow/tax-core";
import { REPO_ROOT } from "./root";
import { FILE_BYTES } from "./archive";
import { isLockedWorkbook, unlockWorkbook } from "./unlock";
import {TAX_OCR_GLOSSARY} from "./workflows/ocr-labels";

/** 화면에 그대로 보여줄 수 있는 실패 이유 */
export class ReadError extends Error {}
export class PasswordError extends ReadError {}
export class BusyError extends ReadError {}

export interface LineLocation {
  /** Only genuine engine-supplied bounding geometry. Absence means not measured. */
  bounds?:{x:number;y:number;width:number;height:number;space:"normalized"|"pixels"};
}
export type ReadResult = { kind: "pages"; pages: string[][]; preview?: Buffer;lineLocations?:LineLocation[][] } |
  { kind: "table"; sheets: Cell[][][]; names: string[];/** 엑셀에서 숨긴 시트의 번호 */hidden?: number[];sheetOrigins?:{row:number;column:number}[] };

export const IMAGE_EXT = ["jpg", "jpeg", "png", "webp", "heic", "heif", "gif", "bmp", "tif", "tiff"];
const TABLE_EXT = ["xls", "xlsx", "xlsm", "csv", "tsv", "txt"];
/** TAXFLOW_OCR=tesseract 로 켜면 맥에서도 서버와 같은 방식으로 읽는다(점검용). */
const isMac = process.platform === "darwin" && process.env.TAXFLOW_OCR !== "tesseract";
const require = createRequire(path.join(REPO_ROOT, "package.json"));

interface Word {
  text: string;
  x: number;
  y: number;
  h: number;
  w?:number;
}

/** 글자 조각을 같은 높이끼리 한 줄로 묶는다. 라벨과 금액이 멀리 떨어져 있어도 이어진다. */
export function locatedLines(words: Word[],space?:"normalized"|"pixels"): Array<{text:string;location:LineLocation}> {
  if (words.length > 20000) throw new ReadError("한 쪽에 글자가 너무 많아요. 나눠서 올려 주세요.");
  const sorted = words.filter((word) => word.text.trim()).sort((a, b) => a.y - b.y);
  const rows: { y: number; h: number; words: Word[] }[] = [];
  for (const word of sorted) {
    const middle = word.y + word.h / 2;
    const row = rows.find((item) => Math.abs(item.y - middle) < Math.min(item.h, word.h) * 0.55);
    if (row) {
      row.words.push(word);
      row.y = (row.y * (row.words.length - 1) + middle) / row.words.length;
    } else rows.push({ y: middle, h: word.h, words: [word] });
  }
  return rows
    .sort((a,b)=>a.y-b.y)
    .map(row=>{
      const text=row.words.sort((a,b)=>a.x-b.x).map(word=>word.text.trim()).join(" ");
      const location:LineLocation={};
      if(space&&row.words.every(w=>[w.x,w.y,w.h,w.w].every(v=>typeof v==="number"&&Number.isFinite(v)&&v>=0)&&
          (w.w??0)>0&&w.h>0&&(space==="pixels"||w.x+(w.w??0)<=1.001&&w.y+w.h<=1.001))) {
        const x=Math.min(...row.words.map(w=>w.x)), y=Math.min(...row.words.map(w=>w.y));
        const right=Math.max(...row.words.map(w=>w.x+w.w!)),bottom=Math.max(...row.words.map(w=>w.y+w.h));
        location.bounds={x,y,width:right-x,height:bottom-y,space};
      }
      return {text,location};
    });
}
export function toLines(words:Word[]):string[]{return locatedLines(words).map(row=>row.text);}


/** macOS에 들어 있는 글자 인식(Vision). 스캔한 PDF도 쪽마다 그림으로 바꿔 읽는다. */
const VISION = `
ObjC.import('Vision');ObjC.import('Foundation');ObjC.import('PDFKit');ObjC.import('AppKit');
function read(h){
  const r=$.VNRecognizeTextRequest.alloc.init;r.recognitionLevel=0;r.usesLanguageCorrection=true;
  r.recognitionLanguages=$(['ko-KR','en-US']);
  r.customWords=$(${JSON.stringify(TAX_OCR_GLOSSARY)});
  if(!h.performRequestsError($([r]),$()))throw new Error('vision');
  const out=[],o=r.results;
  for(let i=0;i<o.count;i++){const x=o.objectAtIndex(i),c=x.topCandidates(1);if(!c.count)continue;const b=x.boundingBox;
    out.push({text:ObjC.unwrap(c.objectAtIndex(0).string),x:b.origin.x,y:1-b.origin.y-b.size.height,h:b.size.height,w:b.size.width})}
  return out}
function run(a){
  const u=$.NSURL.fileURLWithPath(a[0]),none=$.NSDictionary.dictionary;
  if(a[1]!=='pdf')return JSON.stringify([read($.VNImageRequestHandler.alloc.initWithURLOptions(u,none))]);
  const d=$.PDFDocument.alloc.initWithURL(u),pages=[];
  for(let i=0;i<Math.min(d.pageCount,30);i++){
    const p=d.pageAtIndex(i),s=p.boundsForBox(0).size;
    const img=p.thumbnailOfSizeForBox($.NSMakeSize(s.width*2.5,s.height*2.5),0);
    pages.push(read($.VNImageRequestHandler.alloc.initWithDataOptions(img.TIFFRepresentation,none)))}
  return JSON.stringify(pages)}`;

// 같은 보관함의 사진을 연달아 읽을 때 Vision 초기화도 한 번만 한다.
let vision: ChildProcessWithoutNullStreams | undefined;
const visionLoop = VISION + String.raw`
const input=$.NSFileHandle.fileHandleWithStandardInput, output=$.NSFileHandle.fileHandleWithStandardOutput;
let pending='';
for (;;) {
  const data=input.availableData;
  if (!data.length) break;
  pending+=ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data,4));
  if (!pending.endsWith('\n')) continue;
  let result;
  try { result=run(JSON.parse(pending)); } catch(e) { result='null'; }
  output.writeData($(result+'\n').dataUsingEncoding(4));
  pending='';
}`;
function visionImage(file: string, ext: string): Promise<string> {
  if (!vision) {
    vision = spawn("/usr/bin/osascript", ["-l","JavaScript","-e",visionLoop]);
    vision.stderr.resume();
    vision.stdin.on("error", () => vision?.kill("SIGKILL"));
  }
  const proc = vision;
  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => proc.kill("SIGKILL"), 80_000);
    function cleanup() {
      clearTimeout(timer);
      proc.stdout.off("data", receive);
      proc.off("exit", failed).off("error", failed);
    }
    function failed() { cleanup(); reject(new Error("vision")); }
    function receive(chunk: string) {
      output += chunk;
      if (output.length > 12 * 1024 * 1024) { proc.kill("SIGKILL"); return; }
      if (output.endsWith("\n")) { cleanup(); resolve(output); }
    }
    proc.once("exit", failed).once("error", failed);
    proc.stdout.setEncoding("utf8").on("data", receive);
    proc.stdin.write(JSON.stringify([file,ext]) + "\n");
  });
}

async function readWithVision(buffer: Buffer, ext: string): Promise<{pages:string[][];lineLocations:LineLocation[][]}> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "taxflow-"));
  try {
    const file = path.join(dir, `in.${ext}`);
    await writeFile(file, buffer, { mode: 0o600 });
    const output = ext !== "pdf" ? await visionImage(file, ext) : await new Promise<string>((resolve, reject) => {
      execFile(
        "/usr/bin/osascript",
        ["-l", "JavaScript", "-e", VISION, file, ext],
        { timeout: 80_000, killSignal: "SIGKILL", maxBuffer: 12 * 1024 * 1024 },
        (error, stdout) => (error ? reject(error) : resolve(stdout)),
      );
    });
    const rows=(JSON.parse(output) as Word[][]).map(words=>locatedLines(words,"normalized"));
    return {pages:rows.map(r=>r.map(l=>l.text)),lineLocations:rows.map(r=>r.map(l=>l.location))};
  } catch {
    throw new ReadError("사진을 열지 못했어요. 다른 사진으로 다시 올려 주세요.");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

type TesseractWorker = import("tesseract.js").Worker;
let worker: Promise<TesseractWorker> | null = null;
let turn: Promise<unknown> = Promise.resolve();

export async function closeOcr() {
  await Promise.all([...readers.values()].map(dispose));
  if (!worker) return;
  const ready = await worker.catch(() => null);
  worker = null;
  await turn.catch(() => undefined);
  await ready?.terminate();
}

/** 한국어·영어 자료를 한 폴더에 모은다. */
async function languageFolder(): Promise<string> {
  const folder = await mkdtemp(path.join(os.tmpdir(), "taxflow-ocr-"));
  for (const code of ["kor", "eng"]) {
    const root = path.dirname(require.resolve(`@tesseract.js-data/${code}/package.json`));
    await copyFile(path.join(root, "4.0.0_best_int", `${code}.traineddata.gz`), path.join(folder, `${code}.traineddata.gz`));
  }
  return folder;
}

/** macOS가 아닌 서버용. 언어 자료를 앱에 함께 담아 인터넷 없이 읽는다. */
async function readWithTesseract(buffer: Buffer): Promise<{pages:string[][];lineLocations:LineLocation[][]}> {
  const { createWorker, PSM } = require("tesseract.js") as typeof import("tesseract.js");
  worker ??= languageFolder().then((langPath) => createWorker(["kor", "eng"], 1, {
    langPath,
    gzip: true,
    cacheMethod: "none",
    errorHandler: () => undefined,
  })).then(async (ready) => {
    await ready.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_COLUMN, preserve_interword_spaces: "0" });
    return ready;
  });
  worker.catch(() => (worker = null));
  const ready = await worker.catch((error: unknown) => {
    console.error("글자 읽기를 준비하지 못했습니다.", error);
    throw new ReadError("지금은 사진을 읽을 수 없어요. PDF나 엑셀로 올려 주세요.");
  });
  const job = turn.catch(() => undefined).then(() => ready.recognize(buffer, {}, { blocks: true }));
  turn = job;
  try {
    const { data } = await job;
    const words: Word[] = (data.blocks ?? []).flatMap((block) =>
      block.paragraphs.flatMap((paragraph) =>
        paragraph.lines.map((line) => ({ text: line.text, x: line.bbox.x0, y: line.bbox.y0, h: line.bbox.y1 - line.bbox.y0, w:line.bbox.x1-line.bbox.x0 })),
      ),
    );
    const lines=locatedLines(words,"pixels");
    return {pages:[lines.map(line=>joinHangul(line.text))],lineLocations:[lines.map(line=>line.location)]};
  } catch {
    throw new ReadError("사진을 열지 못했어요. JPG나 PNG로 다시 올려 주세요.");
  }
}

/** Tesseract는 한글을 한 글자씩 띄우는 일이 잦다: "합 계 금 액" → "합계금액" */
export const joinHangul = (line: string) =>
  line.replace(/(?<=(?:^|\s)[가-힣]) (?=[가-힣](?:\s|$))/g, "").replace(/(\d) ([,.]) ?(\d{3})/g, "$1$2$3");

/** 어떤 PDF는 띄어쓰기를 제어문자나 너비 없는 글자로 담는다. */
const clean = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u00a0\u200b\ufeff]+/g, " ").replace(/ {2,}/g, " ");

/** 암호는 표준입력으로만 전달한다. 원본과 별개로 페이지 내용만 복사한다. */
async function macPreview(buffer: Buffer, password: string) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "preview-"));
  try {
    const file = path.join(dir,"encrypted.pdf");
    const output = path.join(dir,"preview.pdf");
    await writeFile(file, buffer, {mode:0o600});
    const code = `
ObjC.import('PDFKit'); ObjC.import('Foundation');
function run(a){
  const doc=$.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(a[0]));
  const pw=$.NSString.alloc.initWithDataEncoding($.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile,4);
  if(!doc.unlockWithPassword(pw))throw Error('locked');
  const copy=$.PDFDocument.alloc.init;
  for(let i=0;i<doc.pageCount;i++)copy.insertPageAtIndex(doc.pageAtIndex(i),i);
  if(!copy.writeToFile(a[1]))throw Error('output');
}`;
    await new Promise<void>((resolve,reject) => {
      const job = execFile("/usr/bin/osascript", ["-l","JavaScript","-e",code,file,output],
        {timeout: 20000, killSignal:"SIGKILL"}, error => error ? reject(error) : resolve());
      job.stdin?.on("error",reject).end(password);
    });
    if ((await stat(output)).size > FILE_BYTES) throw new ReadError(tooLarge);
    return await readFile(output);
  } finally { await rm(dir, {force:true,recursive:true}); }
}

async function pdfPreview(document: import("pdfjs-dist").PDFDocumentProxy) {
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const factory = document.canvasFactory as {
    create(w:number,h:number): { canvas: { toBuffer(mime:string, quality:number):Buffer } };
    destroy(target: object): void;
  };
  let size = 0;
  for (let n=1;n<=document.numPages;n++) {
    const page = await document.getPage(n);
    const viewport = page.getViewport({scale:1.5});
    const target = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
    try {
      await page.render({ canvas: target.canvas, viewport } as unknown as Parameters<typeof page.render>[0]).promise;
      const jpeg = target.canvas.toBuffer("image/jpeg",90);
      size += jpeg.length;
      if (size > 24*1024*1024) throw new ReadError(tooLarge);
      pdf.addPage([viewport.width,viewport.height]).drawImage(await pdf.embedJpg(jpeg),{ width: viewport.width,height: viewport.height });
    } finally { factory.destroy(target); page.cleanup(); }
  }
  return Buffer.from(await pdf.save());
}

async function readPdf(buffer: Buffer, passwords: string[]): Promise<ReadResult> {
  const root = path.dirname(require.resolve("pdfjs-dist/package.json"));
  const pdfjs = (await import(pathToFileURL(path.join(root, "legacy/build/pdf.mjs")).href)) as typeof import("pdfjs-dist");
  const task = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    cMapUrl: `${path.join(root, "cmaps")}${path.sep}`,
    cMapPacked: true,
    standardFontDataUrl: `${path.join(root, "standard_fonts")}${path.sep}`,
    verbosity: 0,
    maxImageSize: 32_000_000,
  });
  let password: string | undefined;
  let next = 0;
  task.onPassword = (give: (value: string | Error) => void) => {
    password = passwords[next++];
    give(password ?? new PasswordError("암호가 필요해요."));
  };
  let preview: Buffer | undefined;
  const document = await task.promise.catch(async (error: Error) => {
    await task.destroy().catch(() => undefined);
    if (error instanceof PasswordError || error.name === "PasswordException" || next > passwords.length) {
      throw new PasswordError("암호가 필요해요.");
    }
    throw new ReadError("PDF를 열지 못했어요. 파일이 깨졌는지 확인해 주세요.");
  });
  const pages: string[][] = [];
  try {
    if (document.numPages > 60) {
      throw new ReadError("60쪽이 넘는 PDF예요. 누락이 없도록 파일을 나눠 올려 주세요.");
    }
    for (let index = 1; index <= document.numPages; index += 1) {
      const page = await document.getPage(index);
      const { width, height } = page.getViewport({ scale: 1 });
      if (!validSize(width, height, 5_000_000)) throw new ReadError("PDF 쪽 크기가 너무 커요. 크기를 줄여 주세요.");
      const { items } = await page.getTextContent();
      pages.push(
        toLines(
          items.flatMap((item) =>
            "str" in item ? [{ text: clean(item.str), x: item.transform[4] as number, y: height - (item.transform[5] as number), h: item.height || 8 }] : [],
          ),
        ),
      );
    }
    if (password) {
      preview = await (process.platform === "darwin" ? macPreview(buffer,password) : pdfPreview(document))
        .catch(() => undefined);
    }
  } finally { await task.destroy(); }
  const letters = pages.flat().join("").replace(/\s/g, "").length;
  // 짧아도 명확한 금액과 표제가 있는 전표는 스캔 PDF가 아니다.
  const readable = letters >= 20 || /(?:합계|결제금액|지급합계|총급여)[^0-9]{0,6}[0-9]/.test(pages.flat().join("").replace(/\s/g, ""));
  const hasBlank = pages.some((lines) => !lines.length);
  if (readable && !hasBlank) return { kind:"pages", pages, preview };
  if (isMac) {
    if (pages.length > 30) throw new ReadError("스캔 PDF는 30쪽씩 나눠 올려 주세요.");
    const scans = await readWithVision(preview ?? buffer, "pdf");
    return {kind:"pages",pages:pages.map((lines,i)=>readable&&lines.length?lines:scans.pages[i]??[]),preview,
      lineLocations:pages.map((lines,i)=>readable&&lines.length?lines.map(()=>({})):scans.lineLocations[i]??[])};
  }
  if (readable && hasBlank) throw new ReadError("글자를 읽지 못한 쪽이 있어요. 빈 쪽은 빼고 스캔한 쪽은 JPG·PNG로 따로 올려 주세요.");
  throw new ReadError("글자가 없는 스캔 PDF예요. 쪽을 사진(JPG·PNG)으로 올려 주세요.");
}

// ZIP 목록의 크기뿐 아니라 실제로 풀리는 바이트 수도 제한한다.
function checkArchive(data: Buffer) {
  if (data.readUInt16LE(0) !== 0x4b50 || data[2] >= 9 || data[3] >= 9) return;
  const limit = 64 * 1024 * 1024;
  const bad = new ReadError("엑셀 압축 크기가 너무 크거나 손상됐어요. 시트를 나눠 다시 저장해 주세요.");
  try {
    const end = data.lastIndexOf(Buffer.from("504b0506", "hex"));
    if (end < 0 || end + 22 + data.readUInt16LE(end + 20) !== data.length) throw bad;
    const count = data.readUInt16LE(end + 10);
    const directory = data.readUInt32LE(end+16);
    // SheetJS는 디스크별 개수와 로컬 헤더, ZIP64 추가 필드도 사용한다.
    if (!count || count > 2048 || data.readUInt32LE(end+4) || count !== data.readUInt16LE(end+8) ||
        directory + data.readUInt32LE(end+12) !== end) throw bad;
    function extra(at: number, length: number, size: number, packed: number) {
      const stop = at+length;
      while (at < stop) {
        const id = data.readUInt16LE(at), bytes = data.readUInt16LE(at+2);
        if (at+4+bytes > stop) throw bad;
        if (id===1 && (bytes<16 || data.readBigUInt64LE(at+4)!==BigInt(size) ||
            data.readBigUInt64LE(at+12)!==BigInt(packed))) throw bad;
        at += bytes+4;
      }
    }
    const spans: [number,number][] = [];
    let pos = directory;
    let total = 0;
    for (let i = 0; i < count; i++) {
      if (data.readUInt32LE(pos) !== 0x02014b50) throw bad;
      const compressed = data.readUInt32LE(pos + 20);
      const size = data.readUInt32LE(pos + 24);
      const local = data.readUInt32LE(pos + 42);
      const method = data.readUInt16LE(pos + 10);
      total += size;
      if (total > limit || data.readUInt32LE(local) !== 0x04034b50 ||
          data.readUInt16LE(local + 8) !== method || data.readUInt32LE(local + 22) > size ||
          data.readUInt32LE(local + 18) > compressed) throw bad;
      const flags = data.readUInt16LE(pos+8);
      const length = data.readUInt16LE(pos+28);
      const checksum = data.readUInt32LE(pos+16);
      if (flags & 0x2041 || flags !== data.readUInt16LE(local+6) || length !== data.readUInt16LE(local+26) ||
          !data.subarray(local+30,local+30+length).equals(data.subarray(pos+46,pos+46+length))) throw bad;
      if (!(flags & 8) && (data.readUInt32LE(local+14)!==checksum ||
          data.readUInt32LE(local+18)!==compressed || data.readUInt32LE(local+22)!==size)) throw bad;
      const start = local + 30 + length + data.readUInt16LE(local+28);
      if (start + compressed > directory || (method!==8 && method!==0)) throw bad;
      extra(pos+46+length,data.readUInt16LE(pos+30),size,compressed);
      extra(local+30+length,data.readUInt16LE(local+28),size,compressed);
      spans.push([local,start+compressed]);
      const bytes = data.subarray(start,start+compressed);
      const raw = method===8 ? inflateRawSync(bytes,{maxOutputLength:size+1}) : bytes;
      if (raw.length!==size || crc32(raw)!==checksum) throw bad;
      pos += 46 + data.readUInt16LE(pos + 28) + data.readUInt16LE(pos + 30) + data.readUInt16LE(pos + 32);
    }
    spans.sort((a,b)=>a[0]-b[0]);
    if (pos !== end || spans.some(([start],i)=>i>0 && start<spans[i-1]![1])) throw bad;
  } catch { throw bad; }
}

function validSize(w: number, h: number, pixels = 32_000_000) {
  return w > 0 && h > 0 && w <= 16000 && h <= 16000 && w * h <= pixels;
}

function checkImage(b: Buffer, ext: string) {
  const check = (w: number, h: number) => {
    if (!validSize(w,h)) throw new ReadError("사진 해상도가 너무 높아요. 크기를 줄여 다시 올려 주세요.");
  };
  if (ext === "png" && b.length >= 24) check(b.readUInt32BE(16), b.readUInt32BE(20));
  if (ext === "gif" && b.length >= 10) check(b.readUInt16LE(6), b.readUInt16LE(8));
  if (ext === "bmp" && b.length >= 26) check(b.readInt32LE(18), Math.abs(b.readInt32LE(22)));
  if (ext === "webp" && b.length >= 30) {
    const kind = b.toString("ascii",12,16);
    if (kind === "VP8X") check(1+b.readUIntLE(24,3),1+b.readUIntLE(27,3));
    if (kind === "VP8 ") check(b.readUInt16LE(26)&16383,b.readUInt16LE(28)&16383);
    if (kind === "VP8L") check(1+(b.readUInt16LE(21)&16383),1+((b.readUInt32LE(21)>>>14)&16383));
  }
  if (ext === "jpg" || ext === "jpeg") {
    for (let pos = 2; pos + 9 < b.length && b[pos] === 255;) {
      const marker = b[pos+1]!;
      if (marker === 255) { pos++; continue; }
      if (marker === 0xda || marker === 0xd9) break;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4,0xc8,0xcc].includes(marker)) {
        check(b.readUInt16BE(pos+7),b.readUInt16BE(pos+5));
        return;
      }
      pos += b.readUInt16BE(pos+2) + 2;
    }
  }
  if (ext === "heic" || ext === "heif") {
    for (let i = b.indexOf("ispe"); i >= 0 && i+16 <= b.length; i = b.indexOf("ispe",i+4)) {
      check(b.readUInt32BE(i+8),b.readUInt32BE(i+12));
    }
  }
  if (["tif","tiff"].includes(ext) && b.length >= 8) {
    const le = b[0] === 73;
    const short = (pos: number) => le ? b.readUInt16LE(pos) : b.readUInt16BE(pos);
    const long = (pos: number) => le ? b.readUInt32LE(pos) : b.readUInt32BE(pos);
    const start = long(4);
    let w = 0, h = 0;
    if (start + 2 > b.length) return;
    const count = short(start);
    for (let i = 0; i < count; i++) {
      const pos = start + 2 + 12*i;
      if (pos + 12 > b.length) break;
      const value = short(pos+2) === 3 ? short(pos+8) : long(pos+8);
      if (short(pos) === 256) w = value;
      if (short(pos) === 257) h = value;
    }
    if (w && h) check(w,h);
  }
}

function readTable(buffer: Buffer, ext: string, passwords: string[]): Extract<ReadResult, { kind: "table" }> {
  try {
    if (buffer.length >= 4) checkArchive(buffer);
    let book: XLSX.WorkBook;
    if (["csv", "tsv", "txt"].includes(ext)) {
      let text: string;
      // 엑셀의 "유니코드 텍스트"는 UTF-16이다.
      const wide = startsWith(buffer, 0xff, 0xfe) ? "utf-16le" : startsWith(buffer, 0xfe, 0xff) ? "utf-16be" : undefined;
      try {
        text = new TextDecoder(wide ?? "utf-8", { fatal: true }).decode(buffer);
      } catch {
        if (wide) throw new ReadError("글자가 깨진 파일이에요. 엑셀에서 다시 저장해 올려 주세요.");
        text = new TextDecoder("euc-kr").decode(buffer); // 카드사 CSV는 아직 CP949가 많다.
      }
      text = text.replace(/^\uFEFF/, "");
      if (/^PK[\x00-\x08]{2}/.test(text)) throw new ReadError("엑셀 파일은 원래 형식으로 올려 주세요.");
      book = XLSX.read(text, { type: "string", raw: true });
    } else {
      if (isLockedWorkbook(buffer)) {
        const plain = unlockWorkbook(buffer,passwords);
        if (!plain) throw new PasswordError("암호가 필요해요.");
        try {
          if (plain.readUInt32LE(0) !== 0x04034b50) throw new ReadError("엑셀을 열지 못했어요. 파일이 깨졌는지 확인해 주세요.");
          return readTable(plain,"xlsx",[]);
        } finally { plain.fill(0); }
      }
      const options = { type: "buffer", cellDates: false, cellNF: true, dense: true } as const;
      try {
        book = XLSX.read(buffer,options);
      } catch (error) {
        if (!/password/i.test(String(error))) throw error;
        // 구형 XLS만 SheetJS 암호 처리 경로를 사용한다.
        let opened: XLSX.WorkBook | undefined;
        for (const password of passwords) {
          try { opened = XLSX.read(buffer,{...options,password}); break; }
          catch (e) { if (!/password/i.test(String(e))) throw e; }
        }
        if (!opened) throw new PasswordError("암호가 필요해요.");
        book = opened;
      }
    }
    let cells = 0;
    for (const name of book.SheetNames) {
      const sheet = book.Sheets[name]!;
      const range = XLSX.utils.decode_range(sheet["!ref"] ?? "A1");
      // 일부 내보내기 도구의 dimension은 실제 마지막 행보다 작다. 한도와 변환에 같은 범위를 쓴다.
      const data = sheet["!data"] as XLSX.CellObject[][] | undefined;
      data?.forEach((row, r) => {
        if (r >= range.s.r && r <= range.e.r && !range.s.c && row.length <= range.e.c + 1) return;
        row.forEach((cell, c) => {
          if (cell?.v == null) return;
          range.s.r = Math.min(range.s.r,r);
          range.s.c = Math.min(range.s.c,c);
          range.e.r = Math.max(range.e.r,r);
          range.e.c = Math.max(range.e.c,c);
        });
      });
      if (data?.length) sheet["!ref"] = XLSX.utils.encode_range(range);
      const height = range.e.r - range.s.r + 1;
      const width = range.e.c - range.s.c + 1;
      cells += width * height;
      if (height > 50000 || width > 512 || cells > 1_000_000 || book.SheetNames.length > 100) {
        throw new ReadError("엑셀 범위가 너무 커요. 빈 행과 열을 지우거나 나눠서 올려 주세요.");
      }
    }
    const offset = book.Workbook?.WBProps?.date1904 ? 1462 : 0;
    const sheetOrigins=book.SheetNames.map(name=>{const edge=XLSX.utils.decode_range(book.Sheets[name]!["!ref"]??"A1").s;return {row:edge.r,column:edge.c};});
    const sheets = book.SheetNames.map((name) => {
      const sheet = book.Sheets[name]!;
      // 날짜는 표준 일련번호로, 표시할 때 축소·반올림하거나 부호를 숨긴 숫자는 원래 값으로 읽는다.
      const data = sheet["!data"] as XLSX.CellObject[][] | undefined;
      data?.forEach(row => row.forEach(cell => {
        if (cell?.t === "n" && typeof cell.z === "string" && XLSX.SSF.is_date(cell.z)) {
          cell.w = String(Math.floor(Number(cell.v)) + offset);
        } else if (cell?.t === "n" && cell.w !== undefined && cell.w !== String(cell.v)) {
          const display = cell.w.replace(/[,₩￦원\s]/g, "");
          // 앞자리 0이 있는 승인번호 등 값이 같은 표시는 그대로 둔다.
          // 수식이 만든 소수점 아래 찌꺼기는 화면에 보이는 반올림 금액이 맞다.
          if (/^[+-]?\d+(?:\.\d+)?$/.test(display) && Math.abs(Number(display) - Number(cell.v)) >= 1) cell.w = String(cell.v);
        }
      }));
      return XLSX.utils.sheet_to_json<Cell[]>(sheet, { header: 1, raw: false, defval: "" });
    });
    const hidden=book.SheetNames.flatMap((_,i)=>book.Workbook?.Sheets?.[i]?.Hidden?[i]:[]);
    return {kind:"table",sheets,names:book.SheetNames,sheetOrigins,...(hidden.length>0&&{hidden})};
  } catch (error) {
    if (error instanceof ReadError) throw error;
    throw new ReadError(
      /password|encrypt/i.test(String(error))
        ? "암호가 걸린 엑셀이에요. 암호를 풀고 다시 저장해서 올려 주세요."
        : "표를 열지 못했어요. 엑셀에서 다시 저장한 뒤 올려 주세요.",
    );
  }
}

const startsWith = (buffer: Buffer, ...bytes: number[]) => bytes.every((byte, index) => buffer[index] === byte);

// 이름이 바뀐 통합 문서만 찾는다. 내부 ZIP의 문자열은 보지 않고 압축 해제는 checkArchive 뒤에 한다.
function workbookPackage(b: Buffer): boolean {
  if (!startsWith(b,0x50,0x4b,3,4)) return false;
  const end = b.lastIndexOf(Buffer.from("504b0506","hex"));
  if (end<0 || end+22>b.length || end+22+b.readUInt16LE(end+20)!==b.length) return false;
  let at=b.readUInt32LE(end+16);
  const count=b.readUInt16LE(end+10);
  if (count>2048 || at+b.readUInt32LE(end+12)!==end) return false;
  for(let i=0;i<count;i++) {
    if (at+46>end || b.readUInt32LE(at)!==0x02014b50) return false;
    const length=b.readUInt16LE(at+28);
    if (length===15 && b.toString("latin1",at+46,at+61)==="xl/workbook.xml") return true;
    at+=46+length+b.readUInt16LE(at+30)+b.readUInt16LE(at+32);
  }
  return false;
}

/** 확장자가 없거나 틀려도 내용으로 알아본다. */
export function sniff(buffer: Buffer, name: string): string {
  const ext = path.extname(name).slice(1).toLowerCase();
  if (ext !== "xlsx" && ext !== "xlsm" && workbookPackage(buffer)) return "xlsx";
  if (buffer.subarray(0, 1024).includes("%PDF-")) return "pdf";
  if (startsWith(buffer, 0x47,0x49,0x46,0x38)) return "gif";
  if (startsWith(buffer, 0x42,0x4d) && buffer.length >= 26 && buffer.readUInt32LE(2) === buffer.length) return "bmp";
  if (startsWith(buffer, 73,73,42,0) || startsWith(buffer,77,77,0,42)) return "tiff";
  if (startsWith(buffer, 0xff, 0xd8, 0xff)) return "jpg";
  if (startsWith(buffer, 0x89, 0x50, 0x4e, 0x47)) return "png";
  if (buffer.subarray(4, 12).toString("latin1").match(/^ftyp(hei|mif|hev|avif)/)) return "heic";
  if (buffer.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return ext;
}

async function decode(buffer: Buffer, name: string, passwords: string[]): Promise<ReadResult> {
  const ext = sniff(buffer, name);
  if (buffer.length === 0) throw new ReadError("빈 파일이에요. 다시 내려받아 올려 주세요.");
  if (ext === "pdf") {
    const result = await readPdf(buffer,passwords);
    // 간소화 합계의 빼기 기호만 통일한다. 카드 집계표의 빈칸(–)은 그대로 둔다.
    if (result.kind === "pages") for (const lines of result.pages) {
      if (!lines.some(line => /연말정산간소화|소득(?:[·ㆍ・･.]?세액|\(세액\))?공제증명서류/.test(line.replace(/\s/g, "")))) continue;
      lines.forEach((line, i) => {
        const split = i > 0 && /합계(?:금액)?$/.test(lines[i-1]!.replace(/\s/g, "")) && /^\s*[–—－﹣]\s*[0-9０-９,，]+원?\s*$/.test(line);
        const sign = split ? /^(\s*)[–—－﹣]\s*(?=[0-9０-９])/ : /(합\s*계(?:\s*금\s*액)?[\s:：₩￦]*)[–—－﹣]\s*(?=[0-9０-９])/;
        lines[i] = line.replace(sign, "$1-");
      });
    }
    return result;
  }
  if (IMAGE_EXT.includes(ext)) {
    checkImage(buffer,ext);
    if (isMac) return {kind:"pages",...await readWithVision(buffer,ext)};
    if (ext === "heic" || ext === "heif") throw new ReadError("아이폰 HEIC 사진은 이 서버에서 못 읽어요. JPG로 바꿔 올려 주세요.");
    return {kind:"pages",...await readWithTesseract(buffer)};
  }
  if (TABLE_EXT.includes(ext)) return readTable(buffer, ext, passwords);
  if (ext === "hwp" || ext === "hwpx") throw new ReadError("한글 파일은 PDF로 저장해서 올려 주세요.");
  throw new ReadError("사진, PDF, 엑셀, CSV만 읽을 수 있어요.");
}

export const ocrName = isMac ? "macOS Vision" : "Tesseract";

// 동기식 엑셀 파서나 OCR이 멈춰도 API 이벤트 루프와 다른 방문자의 작업은 계속된다.
type ReaderReply = { result: ReadResult } | { error: string; locked?: boolean };
const tooLarge = "파일이 너무 크거나 복잡해요. 나눠서 올려 주세요.";
if (process.env.TAXFLOW_READER === "1" && process.send) {
  process.on("disconnect", () => process.exit(0));
  process.on("message", async ({ buffer, name, passwords }: { buffer: Buffer; name: string; passwords: string[] }) => {
    let reply: ReaderReply;
    try {
      const result = await decode(buffer, name, passwords);
      if (Buffer.byteLength(JSON.stringify(result.kind === "pages" ? {pages:result.pages,lineLocations:result.lineLocations} : result)) > 16 * 1024 * 1024) throw new ReadError(tooLarge);
      reply = { result };
    } catch (error) {
      reply = { locked: error instanceof PasswordError, error: error instanceof ReadError ? error.message : "파일을 열지 못했어요. 원본을 확인해 주세요." };
    }
    buffer.fill(0);
    process.send!(reply);
  });
}

interface ReaderOptions { passwords?: string[]; timeoutMs?: number; owner?: string | null }
const active = new Set<string>();
const waiting: { owner: string; run: () => void }[] = [];
let queuedBytes = 0;
const busy = () => new BusyError("먼저 올린 파일을 읽고 있어요. 잠시 뒤 다시 올려 주세요.");
function schedule() {
  while (active.size < 2) {
    const index = waiting.findIndex(job => !active.has(job.owner));
    if (index < 0) break;
    const job = waiting.splice(index,1)[0]!;
    active.add(job.owner);
    job.run();
  }
}

export async function readDocument(buffer: Buffer, name: string, options: ReaderOptions = {}): Promise<ReadResult> {
  if (buffer.length > FILE_BYTES) throw new ReadError(tooLarge);
  const owner = options.owner ?? "local";
  // 사진 여러 장이 작은 표의 자리를 모두 차지하지 않도록 건수와 대기 메모리를 따로 제한한다.
  const bytes = buffer.buffer.byteLength;
  if (waiting.length >= 64 || queuedBytes + bytes > 128*1024*1024 ||
      waiting.filter(job => job.owner === owner).length >= 2) throw busy();
  await new Promise<void>((resolve,reject) => {
    queuedBytes += bytes;
    const job = { owner, run() {
      clearTimeout(timer);
      queuedBytes -= bytes;
      resolve();
    }};
    const timer = setTimeout(() => {
      waiting.splice(waiting.indexOf(job),1);
      queuedBytes -= bytes;
      reject(busy());
    }, 50_000);
    waiting.push(job);
    schedule();
  });
  try {
    const ext = sniff(buffer, name);
    const reader = await acquire(owner);
    const child = reader.child;
    clearTimeout(reader.timer);
    child.ref();
    child.channel?.ref();
    return await new Promise<ReadResult>((resolve, reject) => {
      const timer = setTimeout(() => finish({ error: "읽는 시간이 너무 길어요. 나눠서 올려 주세요." }),
        options.timeoutMs ?? (TABLE_EXT.includes(ext) ? 15_000 : 90_000));
      let settled = false;
      const failed = () => finish({ error: tooLarge });
      function finish(reply: ReaderReply) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        child.off("message", finish).off("exit", failed).off("error", failed);
        if ("error" in reply) {
          void dispose(reader);
          reject(reply.locked ? new PasswordError(reply.error) : new ReadError(reply.error));
          return;
        }
        if (++reader.jobs >= 24) void dispose(reader);
        else {
          reader.timer = setTimeout(() => void dispose(reader), 12_000).unref();
          child.channel?.unref();
          child.unref();
        }
        resolve(reply.result);
      }
      child.once("message", finish).once("exit", failed).once("error", failed);
      child.send({ buffer, name, passwords: options.passwords ?? [] }, error => { if (error) failed(); });
    });
  } finally {
    active.delete(owner);
    schedule();
  }
}

// 프로세스는 한 보관함에서만 재사용한다. 방문자가 바뀌면 유휴 프로세스 자체를 폐기한다.
interface Reader {
  owner: string;
  child: ReturnType<typeof fork>;
  dir: string;
  jobs: number;
  timer?: NodeJS.Timeout;
}
const readers = new Map<string, Reader>();
async function dispose(reader: Reader) {
  if (readers.get(reader.owner) !== reader) return;
  readers.delete(reader.owner);
  clearTimeout(reader.timer);
  if (reader.child.exitCode === null && reader.child.signalCode === null && !reader.child.killed) {
    if (reader.child.pid && process.platform !== "win32") {
      try { process.kill(-reader.child.pid, "SIGKILL"); } catch { reader.child.kill("SIGKILL"); }
    } else reader.child.kill("SIGKILL");
  }
  await rm(reader.dir, { recursive: true, force: true, maxRetries: 2 }).catch(() => undefined);
}

async function acquire(owner: string): Promise<Reader> {
  const cached = readers.get(owner);
  if (cached?.child.connected) return cached;
  if (cached) await dispose(cached);
  for (const reader of readers.values()) {
    if (!active.has(reader.owner) && readers.size + [...active].filter(id => !readers.has(id)).length > 2) await dispose(reader);
  }
  const dir = await mkdtemp(path.join(os.tmpdir(), "taxflow-reader-"));
  try {
    const entry = typeof __filename === "string" && __filename.endsWith(".cjs")
      ? __filename : fileURLToPath(import.meta.url);
    const child = fork(entry, [], {
      detached: process.platform !== "win32", serialization: "advanced", stdio: ["ignore","ignore","ignore","ipc"],
      execArgv: ["--max-old-space-size=256", ...(entry.endsWith(".ts") ? ["--import","tsx"] : [])],
      env: {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
        TMPDIR: dir, TEMP: dir, TMP: dir,
        TAXFLOW_ROOT: REPO_ROOT, TAXFLOW_OCR: process.env.TAXFLOW_OCR,
        TAXFLOW_NO_AUTOSTART: "1", TAXFLOW_READER: "1",
      },
    });
    const reader: Reader = { child, owner, dir, jobs: 0 };
    readers.set(owner, reader);
    child.once("exit", () => void dispose(reader));
    return reader;
  } catch {
    await rm(dir, { force: true, recursive: true });
    throw new ReadError("파일 읽기를 시작하지 못했어요.");
  }
}
