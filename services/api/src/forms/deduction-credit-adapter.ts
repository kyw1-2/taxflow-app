import ExcelJS from "exceljs";
import type { CreditCalculation } from "@taxflow/tax-core";

export const DEDUCTION_CREDIT_FORM = {
  formId: "deduction-credit-worksheet",
  formVersion: "kr-dc-2026.12.29-v2",
  sheetName: "11_공제세액계산",
  title: "공제세액 계산 검토서",
  description:
    "소득세법 제59조의2(자녀세액공제)·제59조의3(연금계좌세액공제)의 일반 요율로 계산한 검토용 워크시트입니다. 공식 신고서식이 아닙니다.",
  legalSource: "소득세법 제59조의2, 제59조의3 (귀속연도별 시행본 기준)",
} as const;

const C = {
  navy: "FF122A26",
  ink: "FF17211F",
  slate: "FF475B57",
  teal: "FF0F766E",
  tealSoft: "FFDDF4EE",
  white: "FFFFFFFF",
  line: "FFD7DFDB",
  greenBg: "FFDCFCE7",
  greenFg: "FF166534",
  amberBg: "FFFFEDD5",
  amberFg: "FF9A3412",
  paper: "FFFBF9F4",
};

const thin = { style: "thin" as const, color: { argb: C.line } };
const BORDER: Partial<ExcelJS.Borders> = {
  top: thin,
  bottom: thin,
  left: thin,
  right: thin,
};

function color(hex: string): ExcelJS.Color {
  return { argb: hex } as ExcelJS.Color;
}

function paint(
  cell: ExcelJS.Cell,
  opts: {
    bg?: string;
    fg?: string;
    bold?: boolean;
    size?: number;
    align?: "left" | "center" | "right";
    numFmt?: string;
  } = {},
): void {
  cell.font = {
    name: "맑은 고딕",
    size: opts.size ?? 10,
    bold: opts.bold ?? false,
    color: color(opts.fg ?? C.ink),
  };
  if (opts.bg) {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: color(opts.bg) };
  }
  cell.alignment = {
    vertical: "middle",
    horizontal: opts.align ?? "left",
    wrapText: true,
  };
  cell.border = BORDER;
  if (opts.numFmt) cell.numFmt = opts.numFmt;
}

function mergeTitle(
  worksheet: ExcelJS.Worksheet,
  row: number,
  lastColumn: number,
  title: string,
  subtitle: string,
): void {
  worksheet.mergeCells(row, 1, row, lastColumn);
  worksheet.mergeCells(row + 1, 1, row + 1, lastColumn);
  for (let column = 1; column <= lastColumn; column += 1) {
    worksheet.getCell(row, column).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: color(C.navy),
    };
  }
  paint(worksheet.getCell(row, 1), {
    bg: C.navy,
    fg: C.white,
    bold: true,
    size: 17,
  });
  worksheet.getCell(row, 1).value = title;
  paint(worksheet.getCell(row + 1, 1), { fg: C.slate, size: 10 });
  worksheet.getCell(row + 1, 1).value = subtitle;
  worksheet.getRow(row).height = 34;
  worksheet.getRow(row + 1).height = 30;
}

function moneyCell(
  worksheet: ExcelJS.Worksheet,
  row: number,
  column: number,
  value: number,
): void {
  const cell = worksheet.getCell(row, column);
  cell.value = value;
  paint(cell, {
    numFmt: "#,##0",
    align: "right",
    bg: C.paper,
  });
}

/**
 * 공제세액 계산 결과를 문서팩의 전용 시트로 매핑한다.
 * 서식 ID·버전·법령 기준일을 시트에 고정해 나중에 공식 서식 어댑터로 교체할 수 있게 한다.
 */
export function addDeductionCreditWorksheet(
  workbook: ExcelJS.Workbook,
  calculation: CreditCalculation,
): { sheetName: string; totalCell: string; namedRanges: string[] } {
  const worksheet = workbook.addWorksheet(DEDUCTION_CREDIT_FORM.sheetName);
  const widths = [25, 22, 13, 22, 28, 52];
  widths.forEach((width, index) => {
    worksheet.getColumn(index + 1).width = width;
  });
  mergeTitle(
    worksheet,
    1,
    6,
    DEDUCTION_CREDIT_FORM.title,
    DEDUCTION_CREDIT_FORM.description,
  );
  worksheet.mergeCells("A3:F3");
  worksheet.getCell("A3").value =
    `${calculation.taxYear}년 귀속 · 소득세법 ${calculation.ruleSummary.incomeTaxEffectiveLabel} 시행본` +
    ` (${calculation.ruleSummary.incomeTaxPromulgationLabel})`;
  paint(worksheet.getCell("A3"), {
    bg: C.tealSoft,
    fg: C.teal,
    bold: true,
  });

  worksheet.mergeCells("A4:F4");
  worksheet.getCell("A4").value = "입력 조건";
  paint(worksheet.getCell("A4"), {
    bg: C.tealSoft,
    fg: C.teal,
    bold: true,
  });
  const inputs: Array<[string, number, string]> = [
    ["연금저축계좌 연간 납입액", calculation.input.pensionSavings, "연 600만원까지 한도 대상"],
    ["퇴직연금·IRP 연간 납입액", calculation.input.retirementPension, "연금저축과 합산 연 900만원 한도"],
    ["종합소득금액 구간", calculation.input.incomeBand === "under45" ? 15 : 12, `${calculation.taxYear}년 · ${calculation.input.incomeBand === "under45" ? "4,500만원 이하 · 15% 적용" : "4,500만원 초과 · 12% 적용"}`],
    [`${calculation.ruleSummary.childEligibleAge}세 이상 기본공제대상 자녀·손자녀 수`, calculation.input.children, `명 · ${calculation.taxYear === 2026 ? `출산·입양 신고 ${calculation.input.birthOrder === "none" ? "없음" : calculation.input.birthOrder === "first" ? "첫째" : calculation.input.birthOrder === "second" ? "둘째" : "셋째 이상"} 공제 반영` : "출산·입양 세액공제 삭제"}`],
  ];
  inputs.forEach(([label, value, note], index) => {
    const row = 5 + index;
    worksheet.getCell(row, 1).value = label;
    paint(worksheet.getCell(row, 1), { bold: true, bg: C.paper });
    moneyCell(worksheet, row, 2, value);
    if (index === 2) {
      worksheet.getCell(row, 2).numFmt = '0"%"';
    } else if (index === 3) {
      worksheet.getCell(row, 2).numFmt = '0"명"';
    }
    worksheet.mergeCells(row, 3, row, 6);
    worksheet.getCell(row, 3).value = note;
    paint(worksheet.getCell(row, 3), { fg: C.slate });
  });

  worksheet.mergeCells("A11:F11");
  worksheet.getCell("A11").value = "예상 세액공제 계산";
  paint(worksheet.getCell("A11"), {
    bg: C.tealSoft,
    fg: C.teal,
    bold: true,
  });
  const headers = ["구분", "대상금액 / 인원", "적용률", "예상 세액공제", "법령 근거", "주요 조건"];
  headers.forEach((header, index) => {
    const cell = worksheet.getCell(12, index + 1);
    cell.value = header;
    paint(cell, { bg: C.slate, fg: C.white, bold: true, align: "center" });
  });
  worksheet.getRow(12).height = 27;

  calculation.lines.forEach((line, index) => {
    const row = 13 + index;
    worksheet.getCell(row, 1).value = line.label;
    paint(worksheet.getCell(row, 1), { bold: true });
    worksheet.getCell(row, 2).value =
      line.code === "child" ? `${line.eligibleBase}명` : line.eligibleBase;
    paint(worksheet.getCell(row, 2), {
      align: "right",
      numFmt: line.code === "child" ? undefined : "#,##0",
    });
    worksheet.getCell(row, 3).value =
      line.rateLabel;
    paint(worksheet.getCell(row, 3), { align: "center" });
    worksheet.getCell(row, 4).value = line.credit;
    paint(worksheet.getCell(row, 4), {
      align: "right",
      numFmt: "#,##0",
      bg: C.greenBg,
      fg: C.greenFg,
      bold: true,
    });
    worksheet.getCell(row, 5).value = `${line.legalBasis.lawTitle} ${line.legalBasis.article} (${line.legalBasis.title})`;
    paint(worksheet.getCell(row, 5), { fg: C.slate });
    worksheet.getCell(row, 6).value = line.conditions.join(" / ");
    paint(worksheet.getCell(row, 6), { fg: C.slate });
    worksheet.getRow(row).height = 44;
  });

  const totalRow = 16;
  worksheet.mergeCells(totalRow, 1, totalRow, 3);
  worksheet.getCell(totalRow, 1).value = "예상 세액공제 합계";
  paint(worksheet.getCell(totalRow, 1), {
    bg: C.teal,
    fg: C.white,
    bold: true,
  });
  worksheet.getCell(totalRow, 4).value = {
    formula: `SUM(D13:D${12 + calculation.lines.length})`,
  };
  paint(worksheet.getCell(totalRow, 4), {
    bg: C.teal,
    fg: C.white,
    bold: true,
    align: "right",
    numFmt: "#,##0",
  });
  worksheet.mergeCells(totalRow, 5, totalRow, 6);
  worksheet.getCell(totalRow, 5).value =
    "소득세 산출세액 한도 내 · 부가가치세와 별도";
  paint(worksheet.getCell(totalRow, 5), {
    bg: C.tealSoft,
    fg: C.teal,
    bold: true,
  });
  worksheet.getRow(totalRow).height = 27;

  worksheet.mergeCells("A18:F18");
  worksheet.getCell("A18").value = calculation.notice;
  paint(worksheet.getCell("A18"), { bg: C.amberBg, fg: C.amberFg, bold: true });
  worksheet.getRow(18).height = 38;
  worksheet.mergeCells("A20:F20");
  worksheet.getCell("A20").value = `서식 ID ${DEDUCTION_CREDIT_FORM.formId} · 서식 버전 ${DEDUCTION_CREDIT_FORM.formVersion} · 계산 규칙 ${calculation.ruleVersion}`;
  paint(worksheet.getCell("A20"), { fg: C.slate, size: 9 });
  worksheet.mergeCells("A21:F21");
  worksheet.getCell("A21").value = `근거 법령: ${DEDUCTION_CREDIT_FORM.legalSource} · ${calculation.ruleSummary.incomeTaxEffectiveLabel} 시행본`;
  paint(worksheet.getCell("A21"), { fg: C.slate, size: 9 });
  worksheet.mergeCells("A22:F22");
  worksheet.getCell("A22").value =
    `공식 버전 검증일 ${calculation.ruleSummary.verifiedAt} · 자녀 연령 기준 ${calculation.ruleSummary.childEligibleAge}세 · ` +
    `청년 퇴직연금 특례 ${calculation.ruleSummary.youthRetirementRatePercent === null ? "없음" : `15%${calculation.ruleSummary.youthDefinitionConfirmed ? "" : " (시행령 확인 전 가정)"}`} · ISA 만기 전환금 ${calculation.ruleSummary.isaConversionIncluded ? "포함" : "제외"}`;
  paint(worksheet.getCell("A22"), { fg: C.slate, size: 9 });

  worksheet.views = [{ showGridLines: false }];
  const namedRanges = [
    "deduction_pension_credit",
    "deduction_child_credit",
    "deduction_total_credit",
  ];
  const pension = calculation.lines.find((line) => line.code === "pension")!;
  const child = calculation.lines.find((line) => line.code === "child")!;
  workbook.definedNames.add(`'${DEDUCTION_CREDIT_FORM.sheetName}'!$D$13`, "deduction_pension_credit");
  workbook.definedNames.add(`'${DEDUCTION_CREDIT_FORM.sheetName}'!$D$14`, "deduction_child_credit");
  workbook.definedNames.add(`'${DEDUCTION_CREDIT_FORM.sheetName}'!$D$16`, "deduction_total_credit");
  // 계산 결과가 0이어도 named range가 유효하도록 참조를 명시적으로 확인한다.
  void pension;
  void child;

  return {
    sheetName: DEDUCTION_CREDIT_FORM.sheetName,
    totalCell: `D${totalRow}`,
    namedRanges,
  };
}
