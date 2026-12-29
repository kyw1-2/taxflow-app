import { execFile } from "node:child_process";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as XLSX from "xlsx";
import type { Cell } from "@taxflow/tax-core";
import { REPO_ROOT } from "./store";

/** 화면에 그대로 보여줄 수 있는 실패 이유 */
export class ReadError extends Error {}

export type ReadResult = { kind: "pages"; pages: string[][] } | { kind: "table"; sheets: Cell[][][] };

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
}

/** 글자 조각을 같은 높이끼리 한 줄로 묶는다. 라벨과 금액이 멀리 떨어져 있어도 이어진다. */
export function toLines(words: Word[]): string[] {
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
    .sort((a, b) => a.y - b.y)
    .map((row) => row.words.sort((a, b) => a.x - b.x).map((word) => word.text.trim()).join(" "));
}

/** macOS에 들어 있는 글자 인식(Vision). 스캔한 PDF도 쪽마다 그림으로 바꿔 읽는다. */
const VISION = `
ObjC.import('Vision');ObjC.import('Foundation');ObjC.import('PDFKit');ObjC.import('AppKit');
function read(h){
  const r=$.VNRecognizeTextRequest.alloc.init;r.recognitionLevel=0;r.usesLanguageCorrection=true;
  r.recognitionLanguages=$(['ko-KR','en-US']);
  if(!h.performRequestsError($([r]),$()))throw new Error('vision');
  const out=[],o=r.results;
  for(let i=0;i<o.count;i++){const x=o.objectAtIndex(i),c=x.topCandidates(1);if(!c.count)continue;const b=x.boundingBox;
    out.push({text:ObjC.unwrap(c.objectAtIndex(0).string),x:b.origin.x,y:1-b.origin.y-b.size.height,h:b.size.height})}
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

async function readWithVision(buffer: Buffer, ext: string): Promise<string[][]> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "taxflow-"));
  try {
    const file = path.join(dir, `in.${ext}`);
    await writeFile(file, buffer, { mode: 0o600 });
    const output = await new Promise<string>((resolve, reject) => {
      execFile(
        "/usr/bin/osascript",
        ["-l", "JavaScript", "-e", VISION, file, ext],
        { timeout: 90_000, maxBuffer: 32 * 1024 * 1024 },
        (error, stdout) => (error ? reject(error) : resolve(stdout)),
      );
    });
    return (JSON.parse(output) as Word[][]).map(toLines);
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
async function readWithTesseract(buffer: Buffer): Promise<string[][]> {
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
        paragraph.lines.map((line) => ({ text: line.text, x: line.bbox.x0, y: line.bbox.y0, h: line.bbox.y1 - line.bbox.y0 })),
      ),
    );
    return [toLines(words).map(joinHangul)];
  } catch {
    throw new ReadError("사진을 열지 못했어요. JPG나 PNG로 다시 올려 주세요.");
  }
}

/** Tesseract는 한글을 한 글자씩 띄우는 일이 잦다: "합 계 금 액" → "합계금액" */
export const joinHangul = (line: string) =>
  line.replace(/(?<=(?:^|\s)[가-힣]) (?=[가-힣](?:\s|$))/g, "").replace(/(\d) ([,.]) ?(\d{3})/g, "$1$2$3");

/** 어떤 PDF는 띄어쓰기를 제어문자나 너비 없는 글자로 담는다. */
const clean = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u00a0\u200b\ufeff]+/g, " ").replace(/ {2,}/g, " ");

async function readPdf(buffer: Buffer): Promise<string[][]> {
  const root = path.dirname(require.resolve("pdfjs-dist/package.json"));
  const pdfjs = (await import(pathToFileURL(path.join(root, "legacy/build/pdf.mjs")).href)) as typeof import("pdfjs-dist");
  const task = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    cMapUrl: `${path.join(root, "cmaps")}${path.sep}`,
    cMapPacked: true,
    standardFontDataUrl: `${path.join(root, "standard_fonts")}${path.sep}`,
    verbosity: 0,
  });
  const document = await task.promise.catch((error: Error) => {
    throw new ReadError(
      error.name === "PasswordException"
        ? "암호가 걸린 PDF예요. 홈택스에서 '암호 없이' 받거나 암호를 푼 뒤 올려 주세요."
        : "PDF를 열지 못했어요. 파일이 깨졌는지 확인해 주세요.",
    );
  });
  const pages: string[][] = [];
  if (document.numPages > 60) {
    await task.destroy();
    throw new ReadError("60쪽이 넘는 PDF예요. 누락이 없도록 파일을 나눠 올려 주세요.");
  }
  for (let index = 1; index <= document.numPages; index += 1) {
    const page = await document.getPage(index);
    const { height } = page.getViewport({ scale: 1 });
    const { items } = await page.getTextContent();
    pages.push(
      toLines(
        items.flatMap((item) =>
          "str" in item ? [{ text: clean(item.str), x: item.transform[4] as number, y: height - (item.transform[5] as number), h: item.height || 8 }] : [],
        ),
      ),
    );
  }
  await task.destroy();
  const letters = pages.flat().join("").replace(/\s/g, "").length;
  // 짧아도 명확한 금액과 표제가 있는 전표는 스캔 PDF가 아니다.
  const readable = letters >= 20 || /(?:합계|결제금액|지급합계|총급여)[^0-9]{0,6}[0-9]/.test(pages.flat().join("").replace(/\s/g, ""));
  const hasBlank = pages.some((lines) => !lines.length);
  if (readable && !hasBlank) return pages;
  if (isMac) {
    if (pages.length > 30) throw new ReadError("스캔 PDF는 30쪽씩 나눠 올려 주세요.");
    const scans = await readWithVision(buffer, "pdf");
    return pages.map((lines, i) => readable && lines.length ? lines : scans[i] ?? []);
  }
  if (readable && hasBlank) throw new ReadError("글자를 읽지 못한 쪽이 있어요. 빈 쪽은 빼고 스캔한 쪽은 JPG·PNG로 따로 올려 주세요.");
  throw new ReadError("글자가 없는 스캔 PDF예요. 쪽을 사진(JPG·PNG)으로 올려 주세요.");
}

function readTable(buffer: Buffer, ext: string): Cell[][][] {
  try {
    let book: XLSX.WorkBook;
    if (["csv", "tsv", "txt"].includes(ext)) {
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
      } catch {
        text = new TextDecoder("euc-kr").decode(buffer); // 카드사 CSV는 아직 CP949가 많다.
      }
      book = XLSX.read(text.replace(/^\uFEFF/, ""), { type: "string", raw: true });
    } else {
      book = XLSX.read(buffer, { type: "buffer", cellDates: false, cellNF: true, dense: true });
    }
    const offset = book.Workbook?.WBProps?.date1904 ? 1462 : 0;
    return book.SheetNames.map((name) => {
      const sheet = book.Sheets[name]!;
      // 날짜만 표준 일련번호로 바꾼다. 승인번호 등의 앞자리 0은 표시 형식을 유지한다.
      const data = sheet["!data"] as XLSX.CellObject[][] | undefined;
      data?.forEach(row => row.forEach(cell => {
        if (cell?.t === "n" && typeof cell.z === "string" && XLSX.SSF.is_date(cell.z)) {
          cell.w = String(Math.floor(Number(cell.v)) + offset);
        }
      }));
      return XLSX.utils.sheet_to_json<Cell[]>(sheet, { header: 1, raw: false, defval: "" });
    });
  } catch (error) {
    throw new ReadError(
      /password|encrypt/i.test(String(error))
        ? "암호가 걸린 엑셀이에요. 암호를 풀고 다시 저장해서 올려 주세요."
        : "표를 열지 못했어요. 엑셀에서 다시 저장한 뒤 올려 주세요.",
    );
  }
}

const startsWith = (buffer: Buffer, ...bytes: number[]) => bytes.every((byte, index) => buffer[index] === byte);

/** 확장자가 없거나 틀려도 내용으로 알아본다. */
export function sniff(buffer: Buffer, name: string): string {
  if (buffer.subarray(0, 1024).includes("%PDF-")) return "pdf";
  if (startsWith(buffer, 0xff, 0xd8, 0xff)) return "jpg";
  if (startsWith(buffer, 0x89, 0x50, 0x4e, 0x47)) return "png";
  if (buffer.subarray(4, 12).toString("latin1").match(/^ftyp(hei|mif|hev|avif)/)) return "heic";
  if (buffer.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return path.extname(name).slice(1).toLowerCase();
}

export async function readDocument(buffer: Buffer, name: string): Promise<ReadResult> {
  const ext = sniff(buffer, name);
  if (buffer.length === 0) throw new ReadError("빈 파일이에요.");
  if (ext === "pdf") return { kind: "pages", pages: await readPdf(buffer) };
  if (IMAGE_EXT.includes(ext)) {
    if (isMac) return { kind: "pages", pages: await readWithVision(buffer, ext) };
    if (ext === "heic" || ext === "heif") throw new ReadError("아이폰 HEIC 사진은 이 서버에서 못 읽어요. JPG로 바꿔 올려 주세요.");
    return { kind: "pages", pages: await readWithTesseract(buffer) };
  }
  if (TABLE_EXT.includes(ext)) return { kind: "table", sheets: readTable(buffer, ext) };
  if (ext === "hwp" || ext === "hwpx") throw new ReadError("한글 파일은 PDF로 저장해서 올려 주세요.");
  throw new ReadError("사진, PDF, 엑셀, CSV만 읽을 수 있어요.");
}

export const ocrName = isMac ? "macOS Vision" : "Tesseract";
