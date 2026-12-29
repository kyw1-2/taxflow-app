import ExcelJS from "exceljs";
import {
  DOCUMENT_KIND_LABELS,
  SEVERITY_LABELS,
  calculateCredits,
  type CaseState,
  type CaseSummary,
  type RequirementEvaluation,
} from "@taxflow/tax-core";
import { addDeductionCreditWorksheet } from "./forms/deduction-credit-adapter";

const C = {
  navy: "FF122A26",
  ink: "FF17211F",
  slate: "FF475B57",
  teal: "FF0F766E",
  tealSoft: "FFDDF4EE",
  paper: "FFFBF9F4",
  white: "FFFFFFFF",
  line: "FFD7DFDB",
  greenBg: "FFDCFCE7",
  greenFg: "FF166534",
  redBg: "FFFEE2E2",
  redFg: "FF991B1B",
  amberBg: "FFFFEDD5",
  amberFg: "FF9A3412",
  yellowBg: "FFFEF3C7",
  yellowFg: "FF92400E",
  blueBg: "FFDBEAFE",
  blueFg: "FF1E40AF",
};

const STATUS_STYLE: Record<string, { bg: string; fg: string }> = {
  확정: { bg: C.greenBg, fg: C.greenFg },
  계산: { bg: C.blueBg, fg: C.blueFg },
  잠정: { bg: C.yellowBg, fg: C.yellowFg },
  확정가능: { bg: C.greenBg, fg: C.greenFg },
  누락: { bg: C.redBg, fg: C.redFg },
  차단: { bg: C.redBg, fg: C.redFg },
  보류: { bg: C.amberBg, fg: C.amberFg },
  "검토 필요": { bg: C.yellowBg, fg: C.yellowFg },
  미반영: { bg: C.amberBg, fg: C.amberFg },
  반영: { bg: C.greenBg, fg: C.greenFg },
  확인됨: { bg: C.greenBg, fg: C.greenFg },
  완료: { bg: C.greenBg, fg: C.greenFg },
};

const thin = { style: "thin" as const, color: { argb: C.line } };
const BORDER: Partial<ExcelJS.Borders> = {
  top: thin,
  bottom: thin,
  left: thin,
  right: thin,
};

function argb(hex: string): ExcelJS.Color {
  return { argb: hex.startsWith("FF") ? hex : `FF${hex}` } as ExcelJS.Color;
}

function paintCell(
  cell: ExcelJS.Cell,
  opts: {
    bg?: string;
    fg?: string;
    bold?: boolean;
    size?: number;
    wrap?: boolean;
    align?: "left" | "center" | "right";
    border?: boolean;
    numFmt?: string;
  } = {},
): void {
  cell.font = {
    name: "맑은 고딕",
    size: opts.size ?? 10,
    bold: opts.bold ?? false,
    color: argb(opts.fg ?? C.ink),
  };
  if (opts.bg) {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: argb(opts.bg) };
  }
  cell.alignment = {
    vertical: "middle",
    horizontal: opts.align ?? "left",
    wrapText: opts.wrap ?? true,
  };
  if (opts.border !== false) cell.border = BORDER;
  if (opts.numFmt) cell.numFmt = opts.numFmt;
}

function styleStatus(cell: ExcelJS.Cell, label: string): void {
  const palette = STATUS_STYLE[label] ?? { bg: C.paper, fg: C.slate };
  paintCell(cell, {
    bg: palette.bg,
    fg: palette.fg,
    bold: true,
    align: "center",
  });
}

function setColumns(
  worksheet: ExcelJS.Worksheet,
  widths: number[],
): void {
  widths.forEach((width, index) => {
    worksheet.getColumn(index + 1).width = width;
  });
}

function addTitle(
  worksheet: ExcelJS.Worksheet,
  title: string,
  subtitle: string,
  columnCount: number,
  tabColor?: string,
): void {
  if (tabColor) worksheet.properties.tabColor = argb(tabColor);
  worksheet.mergeCells(1, 1, 1, columnCount);
  worksheet.mergeCells(2, 1, 2, columnCount);
  for (let col = 1; col <= columnCount; col += 1) {
    worksheet.getCell(1, col).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: argb(C.navy),
    };
  }
  paintCell(worksheet.getCell(1, 1), {
    bg: C.navy,
    fg: C.white,
    size: 17,
    bold: true,
    border: false,
  });
  worksheet.getCell(1, 1).value = title;
  paintCell(worksheet.getCell(2, 1), {
    fg: C.slate,
    size: 10,
    border: false,
  });
  worksheet.getCell(2, 1).value = subtitle;
  worksheet.getRow(1).height = 34;
  worksheet.getRow(2).height = 26;
}

function addTableHeader(
  worksheet: ExcelJS.Worksheet,
  row: number,
  headers: string[],
): void {
  headers.forEach((header, index) => {
    const cell = worksheet.getCell(row, index + 1);
    cell.value = header;
    paintCell(cell, {
      bg: C.slate,
      fg: C.white,
      bold: true,
      align: "center",
    });
  });
  worksheet.getRow(row).height = 26;
}

function addDataRows(
  worksheet: ExcelJS.Worksheet,
  startRow: number,
  rows: Array<Array<string | number | null | undefined>>,
  opts: {
    numberCols?: number[];
    statusCols?: number[];
    rowHeight?: number;
  } = {},
): number {
  let row = startRow;
  for (const values of rows) {
    values.forEach((value, index) => {
      const cell = worksheet.getCell(row, index + 1);
      cell.value = value ?? "";
      const isNumber = typeof value === "number";
      const col = index + 1;
      paintCell(cell, {
        numFmt:
          isNumber && (opts.numberCols?.includes(col) ?? true)
            ? "#,##0"
            : undefined,
        align: isNumber ? "right" : "left",
      });
      if (opts.statusCols?.includes(col) && typeof value === "string") {
        styleStatus(cell, value);
      }
    });
    worksheet.getRow(row).height = opts.rowHeight ?? 24;
    row += 1;
  }
  return row;
}

function addTable(
  worksheet: ExcelJS.Worksheet,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
  widths: number[],
  opts: {
    headerRow?: number;
    numberCols?: number[];
    statusCols?: number[];
    rowHeight?: number;
    autoFilter?: boolean;
  } = {},
): { headerRow: number; firstRow: number; lastRow: number } {
  setColumns(worksheet, widths);
  const headerRow = opts.headerRow ?? 5;
  addTableHeader(worksheet, headerRow, headers);
  const firstRow = headerRow + 1;
  const endRow = addDataRows(worksheet, firstRow, rows, opts);
  if (opts.autoFilter && rows.length > 0) {
    worksheet.autoFilter = {
      from: { row: headerRow, column: 1 },
      to: { row: endRow - 1, column: headers.length },
    };
  }
  worksheet.views = [
    { state: "frozen", ySplit: headerRow, showGridLines: false },
  ];
  return { headerRow, firstRow, lastRow: endRow - 1 };
}

function addTotalRow(
  worksheet: ExcelJS.Worksheet,
  row: number,
  lastColumn: number,
  label: string,
  totals: Record<number, number>,
): void {
  worksheet.mergeCells(row, 1, row, Math.min(3, lastColumn));
  for (let col = 1; col <= lastColumn; col += 1) {
    const cell = worksheet.getCell(row, col);
    paintCell(cell, {
      bg: C.teal,
      fg: C.white,
      bold: true,
      numFmt: totals[col] !== undefined ? "#,##0" : undefined,
      align: col === 1 ? "left" : totals[col] !== undefined ? "right" : "left",
    });
  }
  worksheet.getCell(row, 1).value = label;
  for (const [column, value] of Object.entries(totals)) {
    worksheet.getCell(row, Number(column)).value = value;
  }
  worksheet.getRow(row).height = 27;
}

function addBanner(
  worksheet: ExcelJS.Worksheet,
  row: number,
  text: string,
  columnCount: number,
  kind: "info" | "warn" | "error" = "info",
): void {
  const palette =
    kind === "error"
      ? { bg: C.redBg, fg: C.redFg }
      : kind === "warn"
        ? { bg: C.amberBg, fg: C.amberFg }
        : { bg: C.tealSoft, fg: C.teal };
  worksheet.mergeCells(row, 1, row, columnCount);
  for (let col = 1; col <= columnCount; col += 1) {
    paintCell(worksheet.getCell(row, col), {
      bg: palette.bg,
      fg: palette.fg,
      bold: true,
    });
  }
  worksheet.getCell(row, 1).value = text;
  worksheet.getRow(row).height = 38;
}

function won(value: number): string {
  return `${Math.round(value).toLocaleString("ko-KR")}원`;
}

function requirementStatusLabel(
  requirement: RequirementEvaluation,
): string {
  if (requirement.status === "satisfied") return "확인됨";
  if (requirement.status === "blocked") return "검토 필요";
  return "누락";
}

export async function renderDocumentPack(
  state: CaseState,
  summary: CaseSummary,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "TaxFlow";
  workbook.lastModifiedBy = "TaxFlow";
  workbook.title = `${state.business.name} 신고준비 문서팩`;
  workbook.subject = "검토용 초안 · 공식 신고서 아님";
  workbook.created = new Date();
  workbook.modified = new Date();
  workbook.calcProperties.fullCalcOnLoad = true;

  const readiness = summary.readiness;
  const unmet = summary.requirements.filter(
    (item) => item.status === "missing" || item.status === "blocked",
  );
  const isFinal = readiness.status === "review_ready";

  // 00_표지 -------------------------------------------------------------
  {
    const ws = workbook.addWorksheet("00_표지");
    setColumns(ws, [4, 23, 34, 22, 16, 16]);
    ws.mergeCells("B2:F2");
    ws.getCell("B2").value = "TaxFlow";
    paintCell(ws.getCell("B2"), { fg: C.teal, size: 19, bold: true, border: false });
    ws.getRow(2).height = 30;
    ws.mergeCells("B3:F3");
    ws.getCell("B3").value = "신고준비 문서팩";
    paintCell(ws.getCell("B3"), { fg: C.navy, size: 29, bold: true, border: false });
    ws.getRow(3).height = 46;
    ws.mergeCells("B5:F5");
    ws.getCell("B5").value = isFinal
      ? "준비 완료 · 최종 검토 가능"
      : readiness.p0Blockers > 0
        ? "차단 · 추가 자료 필요"
        : "검토용 초안 · 추가 자료 권장";
    paintCell(ws.getCell("B5"), {
      bg: isFinal ? C.greenBg : readiness.p0Blockers > 0 ? C.redBg : C.amberBg,
      fg: isFinal ? C.greenFg : readiness.p0Blockers > 0 ? C.redFg : C.amberFg,
      bold: true,
      size: 15,
      align: "center",
    });
    ws.getRow(5).height = 36;
    const info = [
      ["사례 ID", state.caseId],
      ["사업자", `${state.business.name} (가상 사례)`],
      ["대표자", state.business.representativeName],
      ["과세기간", state.filing.periodLabel],
      ["신고 대상", state.filing.label],
      ["규칙팩", state.filing.rulepackVersion],
      ["템플릿", state.filing.templateVersion],
      ["준비 현황", `${readiness.satisfied} / ${readiness.total} · ${readiness.progress}%`],
      ["생성 시각", new Date().toLocaleString("ko-KR", { hour12: false })],
    ];
    let row = 7;
    for (const [label, value] of info) {
      const left = ws.getCell(row, 2);
      left.value = label;
      paintCell(left, { bg: "FFE9EFEC", fg: C.slate, bold: true });
      ws.mergeCells(row, 3, row, 6);
      const valueCell = ws.getCell(row, 3);
      valueCell.value = value;
      paintCell(valueCell, {});
      ws.getRow(row).height = 24;
      row += 1;
    }
    ws.mergeCells("B18:F18");
    ws.getCell("B18").value =
      "검토용 초안입니다. 공식 신고서가 아니며, AI는 세액을 확정하지 않습니다. 확정 전에 증빙과 세무 검토를 거치세요.";
    paintCell(ws.getCell("B18"), { bg: C.amberBg, fg: C.amberFg, bold: true });
    ws.getRow(18).height = 34;
    ws.getCell("B20").value = "상태 범례";
    paintCell(ws.getCell("B20"), { fg: C.navy, bold: true, border: false });
    const legend = ["확인됨", "계산", "검토 필요", "누락", "보류"];
    legend.forEach((label, index) => {
      const cell = ws.getCell(21 + index, 2);
      cell.value = label;
      styleStatus(cell, label);
    });
    ws.views = [{ showGridLines: false }];
  }

  // 01_입력요약 ---------------------------------------------------------
  {
    const ws = workbook.addWorksheet("01_입력요약");
    addTitle(
      ws,
      "01 입력요약",
      "확정된 사업자 정보와 사실만 문서팩에 반영합니다.",
      5,
      C.teal,
    );
    const rows = [
      ["사업자", "상호", state.business.name, "확정", "사업자등록증"],
      ["사업자", "대표자", state.business.representativeName, "확정", "사업자등록증"],
      ["사업자", "과세유형", state.business.vatType, "확정", "기본정보 확인"],
      ["사업자", "장부 방식", state.business.bookkeepingType, "확정", "기본정보 확인"],
      ["과세기간", "기간", state.filing.periodLabel, "확정", "사용자 선택"],
      ...state.facts.map((fact) => [
        "확인 사실",
        fact.code,
        String(fact.value),
        fact.status === "confirmed" ? "확정" : "검토 필요",
        fact.source,
      ]),
    ];
    addTable(ws, ["구분", "항목", "값", "상태", "출처"], rows, [18, 34, 48, 14, 34], {
      statusCols: [4],
      rowHeight: 26,
      autoFilter: true,
    });
  }

  // 02_증빙목록 ---------------------------------------------------------
  {
    const ws = workbook.addWorksheet("02_증빙목록");
    addTitle(
      ws,
      "02 증빙목록",
      "업로드된 파일의 지문과 처리 상태입니다. 누락 항목은 08_누락정보에 연결됩니다.",
      6,
      C.teal,
    );
    const rows = state.documents.map((document) => [
      document.id,
      document.name,
      DOCUMENT_KIND_LABELS[document.kind] ?? document.kind,
      `${document.sha256.slice(0, 12)}…`,
      document.status === "confirmed" ? "확인됨" : "검토 필요",
      document.summary ?? document.source,
    ]);
    addTable(
      ws,
      ["문서 ID", "파일명", "증빙 유형", "SHA-256", "상태", "비고"],
      rows,
      [32, 42, 26, 20, 14, 36],
      { statusCols: [5], autoFilter: true },
    );
  }

  // 03_매출명세 ---------------------------------------------------------
  const sales = state.transactions.filter((row) => row.direction === "sale");
  const purchases = state.transactions.filter((row) => row.direction === "purchase");
  let salesTotalRow = 6;
  {
    const ws = workbook.addWorksheet("03_매출명세");
    addTitle(
      ws,
      "03 매출명세",
      "확정된 매출 거래입니다. 세금계산서와 업로드된 카드매출 명세를 함께 표시합니다.",
      8,
      C.teal,
    );
    const rows = sales.map((row) => [
      row.date,
      row.counterparty,
      row.evidenceType,
      row.supplyAmount,
      row.vatAmount,
      row.totalAmount,
      row.source,
      row.confirmed ? "확정" : "검토 필요",
    ]);
    const table = addTable(
      ws,
      ["일자", "거래처(가상)", "증빙유형", "공급가액", "세액", "합계", "원본 행", "상태"],
      rows,
      [13, 24, 16, 16, 14, 16, 30, 12],
      { numberCols: [4, 5, 6], statusCols: [8], autoFilter: true },
    );
    salesTotalRow = table.lastRow + 2;
    const sumRange = (column: string) =>
      rows.length > 0
        ? `SUM(${column}${table.firstRow}:${column}${table.lastRow})`
        : "0";
    addTotalRow(ws, salesTotalRow, 8, "합계", {
      4: { formula: undefined } as unknown as number,
    });
    // addTotalRow는 값만 받으므로 수식은 아래에서 덮어쓴다.
    ws.getCell(salesTotalRow, 4).value = { formula: sumRange("D") };
    ws.getCell(salesTotalRow, 5).value = { formula: sumRange("E") };
    ws.getCell(salesTotalRow, 6).value = { formula: sumRange("F") };
    ws.getCell(salesTotalRow, 7).value = "";
    workbook.definedNames.add(
      `'03_매출명세'!$E$${salesTotalRow}`,
      "vat_sales_vat",
    );
    workbook.definedNames.add(
      `'03_매출명세'!$D$${salesTotalRow}`,
      "vat_sales_supply",
    );
  }

  // 04_매입명세 ---------------------------------------------------------
  let purchaseTotalRow = 6;
  {
    const ws = workbook.addWorksheet("04_매입명세");
    addTitle(
      ws,
      "04 매입명세",
      "확정된 매입 세금계산서입니다. 공제 여부 검토 전에는 잠정치로 표시합니다.",
      8,
      C.teal,
    );
    const rows = purchases.map((row) => [
      row.date,
      row.counterparty,
      row.evidenceType,
      row.supplyAmount,
      row.vatAmount,
      row.totalAmount,
      row.source,
      row.confirmed ? "확정" : "검토 필요",
    ]);
    const table = addTable(
      ws,
      ["일자", "거래처(가상)", "증빙유형", "공급가액", "세액", "합계", "원본 행", "상태"],
      rows,
      [13, 24, 16, 16, 14, 16, 30, 12],
      { numberCols: [4, 5, 6], statusCols: [8], autoFilter: true },
    );
    purchaseTotalRow = table.lastRow + 2;
    const sumRange = (column: string) =>
      rows.length > 0
        ? `SUM(${column}${table.firstRow}:${column}${table.lastRow})`
        : "0";
    addTotalRow(ws, purchaseTotalRow, 8, "합계", {
      4: { formula: undefined } as unknown as number,
    });
    ws.getCell(purchaseTotalRow, 4).value = { formula: sumRange("D") };
    ws.getCell(purchaseTotalRow, 5).value = { formula: sumRange("E") };
    ws.getCell(purchaseTotalRow, 6).value = { formula: sumRange("F") };
    ws.getCell(purchaseTotalRow, 7).value = "";
    workbook.definedNames.add(
      `'04_매입명세'!$E$${purchaseTotalRow}`,
      "vat_purchase_vat",
    );
    workbook.definedNames.add(
      `'04_매입명세'!$D$${purchaseTotalRow}`,
      "vat_purchase_supply",
    );
  }

  // 05_필요경비 ---------------------------------------------------------
  {
    const ws = workbook.addWorksheet("05_필요경비");
    addTitle(
      ws,
      "05 필요경비",
      "소득세 준비를 위한 비용·자산 항목입니다. 증빙이 없으면 금액을 0으로 단정하지 않습니다.",
      5,
      C.teal,
    );
    const incomeRequirements = summary.requirements.filter(
      (item) => item.taxType === "INCOME_TAX" && item.code !== "INCOME_PRIOR_RETURN",
    );
    const rows = incomeRequirements.map((item) => [
      item.title,
      item.status === "satisfied" ? "확인됨" : requirementStatusLabel(item),
      item.status === "satisfied" ? item.reason : item.reason,
      item.needed.join(" / "),
      item.code,
    ]);
    addTable(
      ws,
      ["비용·자산 항목", "상태", "판단 이유", "필요 자료", "요구사항 코드"],
      rows,
      [24, 14, 56, 52, 34],
      { statusCols: [2], rowHeight: 30, autoFilter: true },
    );
  }

  // 06_부가세검토 -------------------------------------------------------
  {
    const ws = workbook.addWorksheet("06_부가세검토");
    addTitle(
      ws,
      "06 부가세검토",
      isFinal
        ? "모든 필수·권장 증빙이 확인된 계산입니다. 그래도 제출 전 세무 검토는 필요합니다."
        : "확보된 증빙만 반영한 잠정 계산입니다. 최종 신고 세액이 아닙니다.",
      4,
      isFinal ? C.teal : C.amberFg,
    );
    setColumns(ws, [36, 20, 16, 58]);
    addTableHeader(ws, 5, ["항목", "금액(원)", "상태", "근거 / 설명"]);
    const rows: Array<[string, unknown, string, string]> = [
      ["매출세액 · 세금계산서+카드", { formula: "vat_sales_vat" }, "계산", "03_매출명세 합계"],
      ["매입세액 · 세금계산서", { formula: "vat_purchase_vat" }, "계산", "04_매입명세 합계"],
      ["차감 납부세액", { formula: "B6-B7" }, isFinal ? "확정가능" : "잠정", isFinal ? "증빙 확인 완료" : "잠정 계산"],
      ["카드매출 반영", sales.some((row) => row.kind === "card_sale") ? "반영됨" : "미반영", sales.some((row) => row.kind === "card_sale") ? "반영" : "미반영", sales.some((row) => row.kind === "card_sale") ? `${won(summary.vat.outputCardVat)} 반영` : "카드매출 명세 미반영"],
      ["최종 상태", isFinal ? "문서팩 생성 가능" : "검토용 초안만 가능", isFinal ? "확인됨" : "보류", isFinal ? "모든 요구사항 충족" : `차단 ${readiness.p0Blockers}개 · 열린 항목 ${readiness.unmet}개`],
    ];
    rows.forEach((row, index) => {
      const rowIndex = 6 + index;
      ws.getCell(rowIndex, 1).value = row[0];
      ws.getCell(rowIndex, 2).value = row[1] as ExcelJS.CellValue;
      ws.getCell(rowIndex, 3).value = row[2];
      ws.getCell(rowIndex, 4).value = row[3];
      [1, 2, 3, 4].forEach((col) => {
        paintCell(ws.getCell(rowIndex, col), {
          align: col === 2 && typeof row[1] === "object" ? "right" : col === 3 ? "center" : "left",
          numFmt: col === 2 && index < 3 ? "#,##0" : undefined,
          bold: col === 1,
        });
      });
      styleStatus(ws.getCell(rowIndex, 3), row[2]);
      ws.getRow(rowIndex).height = 27;
    });
    addBanner(
      ws,
      12,
      `${readiness.headline} ${readiness.subline}`,
      4,
      isFinal ? "info" : readiness.p0Blockers > 0 ? "error" : "warn",
    );
  }

  // 07_소득세검토 -------------------------------------------------------
  {
    const ws = workbook.addWorksheet("07_소득세검토");
    addTitle(
      ws,
      "07 소득세검토",
      "종합소득세 준비 상태입니다. 증빙이 충분하지 않으면 세액을 계산하지 않습니다.",
      4,
      C.amberFg,
    );
    const income = summary.requirements.filter(
      (item) => item.taxType === "INCOME_TAX",
    );
    const rows = income.map((item) => [
      item.title,
      requirementStatusLabel(item),
      item.reason,
      item.needed.join(" / "),
    ]);
    addTable(
      ws,
      ["구분", "상태", "판단 이유", "필요 자료"],
      rows,
      [26, 14, 56, 54],
      { statusCols: [2], rowHeight: 32, autoFilter: true },
    );
    const incomeUnmet = income.filter(
      (item) => item.status === "missing" || item.status === "blocked",
    );
    addBanner(
      ws,
      5 + rows.length + 3,
      incomeUnmet.length > 0
        ? `준비 중: 소득세 관련 ${incomeUnmet.length}개 항목이 아직 필요합니다. 이 시트는 신고서가 아니라 준비 점검표입니다.`
        : "소득세 준비 항목이 모두 확인됐습니다. 세부 세액 계산은 별도 규칙팩에서 진행합니다.",
      4,
      incomeUnmet.length > 0 ? "warn" : "info",
    );
  }

  // 08_누락정보 ---------------------------------------------------------
  {
    const ws = workbook.addWorksheet("08_누락정보");
    addTitle(
      ws,
      "08 누락정보",
      "추가로 필요한 서류와 정보입니다. 상태·이유·다음 행동은 요구사항 코드로 추적합니다.",
      8,
      unmet.some((item) => item.severity === "P0") ? C.redFg : C.teal,
    );
    const rows = unmet.map((item) => [
      item.code,
      item.title,
      requirementStatusLabel(item),
      SEVERITY_LABELS[item.severity],
      item.reason,
      item.needed.join(" / "),
      item.acceptableDocuments.join(" / "),
      item.action,
    ]);
    const table = addTable(
      ws,
      ["요구사항 코드", "항목", "상태", "심각도", "이유", "필요한 것", "대체서류", "다음 행동"],
      rows,
      [31, 22, 11, 9, 44, 34, 34, 44],
      { statusCols: [3], rowHeight: 48, autoFilter: rows.length > 0 },
    );
    if (rows.length === 0) {
      addBanner(ws, table.lastRow + 2, "추가로 필요한 자료가 없습니다. 문서팩을 검토할 단계입니다.", 8, "info");
    }
  }

  // 09_계산근거 ---------------------------------------------------------
  {
    const ws = workbook.addWorksheet("09_계산근거");
    addTitle(
      ws,
      "09 계산근거",
      "각 계산 셀이 어떤 규칙·입력에서 나왔는지 추적합니다.",
      5,
      C.slate,
    );
    const rows = summary.vat.trace.map((line) => [
      line.label,
      line.formula,
      line.value,
      line.target === "netVat" ? "06_부가세검토!B8" : "06_부가세검토!B6~B7",
      summary.vat.rulepackVersion,
    ]);
    addTable(
      ws,
      ["산출물", "계산식 또는 원천", "값(원)", "연결 셀", "규칙 버전"],
      rows,
      [28, 46, 18, 24, 38],
      { numberCols: [3], rowHeight: 28 },
    );
    const infoRow = 5 + rows.length + 2;
    ws.getCell(infoRow, 1).value = "스냅샷 갱신 시각";
    paintCell(ws.getCell(infoRow, 1), { bold: true, fg: C.navy });
    ws.mergeCells(infoRow, 2, infoRow, 5);
    ws.getCell(infoRow, 2).value = state.updatedAt;
    paintCell(ws.getCell(infoRow, 2), {});
    ws.getCell(infoRow + 1, 1).value = "규칙 상태";
    paintCell(ws.getCell(infoRow + 1, 1), { bold: true, fg: C.navy });
    ws.mergeCells(infoRow + 1, 2, infoRow + 1, 5);
    ws.getCell(infoRow + 1, 2).value =
      "초기 시드 · 세무 검토 전. 실제 제출 전에 권위 있는 규칙팩과 세무 검토를 확인하세요.";
    paintCell(ws.getCell(infoRow + 1, 2), { fg: C.slate });
  }

  // 10_변경이력 ---------------------------------------------------------
  {
    const ws = workbook.addWorksheet("10_변경이력");
    addTitle(
      ws,
      "10 변경이력",
      "이 문서팩 생성 시점의 스냅샷입니다. 실제 제품에서는 승인·수정마다 해시 체인을 남깁니다.",
      4,
      C.slate,
    );
    const rows = [
      [
        "v0.1",
        new Date().toLocaleString("ko-KR", { hour12: false }),
        "시스템",
        `${readiness.status === "review_ready" ? "준비 완료" : "검토용 초안"} · ${readiness.satisfied}/${readiness.total} 충족`,
      ],
    ];
    addTable(ws, ["버전", "시각", "주체", "변경"], rows, [10, 28, 18, 64]);
  }

  // 11_공제세액계산: 버전 고정 공제세액 서식 어댑터
  addDeductionCreditWorksheet(workbook, calculateCredits(state.planning));

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
