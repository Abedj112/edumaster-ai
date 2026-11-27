/**
 * ملف Excel التراكمي للحضور والغياب (لكل مجموعة): جدول واحد يتسع لكل المحاضرات.
 *
 * كل حفظ لكشف جديد يضيف عموداً جديداً بتاريخ المحاضرة في **الملف نفسه** عند التصدير التالي (الملف يُبنى من كل الكشوف
 * المحفوظة فيبقى اسمه ثابتاً وتُضاف إليه الأعمدة بترتيب التواريخ). قاعدة الملف:
 *   - الخلايا: «حاضر» أو «غائب»، و**المتأخر يُكتب «غائب»** (لا يُحسب حاضراً)، ومن لم يُسجَّل يترك الخلية فارغة.
 *   - أعمدة تراكمية لكل طالب بمعادلات Excel حقيقية: عدد مرات الغياب، المحاضرات المسجَّلة، نسبة الحضور.
 *   - ورقة ثانية «ملخص الغياب» مرتبة تنازلياً بعدد الغيابات.
 */

import ExcelJS from "exceljs";

import { ApiError } from "@/lib/mutate";
import type { EduMasterDatabase, ID } from "@/types/edumaster";

/** يحوّل رقم عمود (1-based) إلى حرف Excel. */
function columnLetter(index: number): string {
  let n = index;
  let out = "";
  while (n > 0) {
    const rest = (n - 1) % 26;
    out = String.fromCharCode(65 + rest) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export const ABSENT_WORD = "غائب";

/** وقت المسح بتوقيت المؤسسة (EDUMASTER_TIMEZONE، الافتراضي Asia/Hebron) كساعة:دقيقة. */
function scanClock(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: process.env.EDUMASTER_TIMEZONE?.trim() || "Asia/Hebron" }).format(new Date(iso));
  } catch {
    return iso.slice(11, 16);
  }
}
export const PRESENT_WORD = "حاضر";

export interface CumulativeWorkbook {
  buffer: Buffer;
  fileName: string;
}

export async function buildCumulativeWorkbook(db: EduMasterDatabase, sectionId: ID): Promise<CumulativeWorkbook> {
  const section = db.sections.find((item) => item.id === sectionId);
  if (!section) throw new ApiError("المجموعة غير موجودة", 404);
  const course = db.courses.find((item) => item.id === section.courseId);
  const courseName = section.courseName?.trim() || course?.name || "";
  const courseCode = section.courseCode?.trim() || course?.code || "";
  const sheets = db.attendance.filter((item) => item.sectionId === sectionId).sort((a, b) => a.date.localeCompare(b.date));
  const students = section.studentIds
    .map((id) => db.students.find((student) => student.id === id))
    .filter((student): student is NonNullable<typeof student> => Boolean(student))
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "EduMaster AI";
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("الحضور التراكمي", { views: [{ rightToLeft: true, state: "frozen", xSplit: 3, ySplit: 2 }] });

  const FIXED = 3; // #، الطالب، الرقم الجامعي
  const firstDate = FIXED + 1;
  const lastDate = FIXED + Math.max(sheets.length, 0);
  const absencesCol = lastDate + 1;
  const lecturesCol = lastDate + 2;
  const rateCol = lastDate + 3;
  const totalCols = rateCol;

  /* صف العنوان الأول: اسم المساق والمجموعة. */
  sheet.mergeCells(1, 1, 1, Math.max(totalCols, 4));
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = `${courseName}${courseCode ? ` (${courseCode})` : ""} — ${section.name?.trim() || section.code} — سجل الحضور والغياب التراكمي`;
  titleCell.font = { bold: true, size: 13, color: { argb: "FF0C4A6E" } };
  titleCell.alignment = { horizontal: "center", vertical: "middle" };
  titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE0F2FE" } };
  sheet.getRow(1).height = 26;

  /* صف الرؤوس. */
  const headers: string[] = ["#", "اسم الطالب", "الرقم الجامعي", ...sheets.map((item) => (item.title ? `${item.date}\n${item.title}` : item.date)), "عدد مرات الغياب", "المحاضرات المسجَّلة", "نسبة الحضور %"];
  const headerRow = sheet.getRow(2);
  headers.forEach((text, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.value = text;
    cell.font = { bold: true, color: { argb: "FF0F172A" } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: index + 1 >= absencesCol ? "FFFEF3C7" : "FFBAE6FD" } };
    cell.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
  });
  headerRow.height = 34;

  /* صفوف الطلبة. */
  students.forEach((student, rowIndex) => {
    const rowNumber = rowIndex + 3;
    const row = sheet.getRow(rowNumber);
    row.getCell(1).value = rowIndex + 1;
    row.getCell(2).value = student.name;
    row.getCell(3).value = student.studentNumber;
    let absences = 0;
    let recorded = 0;
    let present = 0;
    sheets.forEach((item, sheetIndex) => {
      const mark = item.marks.find((entry) => entry.studentId === student.id);
      const status = mark?.status;
      const cell = row.getCell(firstDate + sheetIndex);
      if (mark?.scannedAt) cell.note = `${mark.status === "late" ? "متأخر — " : ""}مسح رمز QR الساعة ${scanClock(mark.scannedAt)}`;
      if (status === "present") {
        cell.value = PRESENT_WORD;
        recorded += 1;
        present += 1;
      } else if (status === "absent" || status === "late") {
        /* المتأخر يُعامَل غائباً في Excel. */
        cell.value = ABSENT_WORD;
        recorded += 1;
        absences += 1;
      }
      cell.alignment = { horizontal: "center" };
    });
    if (sheets.length > 0) {
      const range = `${columnLetter(firstDate)}${rowNumber}:${columnLetter(lastDate)}${rowNumber}`;
      row.getCell(absencesCol).value = { formula: `COUNTIF(${range},"${ABSENT_WORD}")`, result: absences };
      row.getCell(lecturesCol).value = { formula: `COUNTIF(${range},"${ABSENT_WORD}")+COUNTIF(${range},"${PRESENT_WORD}")`, result: recorded };
      row.getCell(rateCol).value = {
        formula: `IF(${columnLetter(lecturesCol)}${rowNumber}=0,"",ROUND(COUNTIF(${range},"${PRESENT_WORD}")/${columnLetter(lecturesCol)}${rowNumber}*100,0))`,
        result: recorded === 0 ? "" : Math.round((present / recorded) * 100),
      };
    } else {
      row.getCell(absencesCol).value = 0;
      row.getCell(lecturesCol).value = 0;
    }
    for (let col = 1; col <= totalCols; col += 1) {
      const cell = row.getCell(col);
      cell.border = { top: { style: "hair" }, bottom: { style: "hair" }, left: { style: "hair" }, right: { style: "hair" } };
      if (col === 1 || col >= absencesCol) cell.alignment = { horizontal: "center" };
    }
    row.getCell(absencesCol).font = { bold: true, color: { argb: "FFB91C1C" } };
  });

  /* ألوان مشروطة للحضور/الغياب كي تبقى صحيحة عند تعديل المدرس لخلية يدوياً. */
  if (sheets.length > 0 && students.length > 0) {
    const area = `${columnLetter(firstDate)}3:${columnLetter(lastDate)}${students.length + 2}`;
    sheet.addConditionalFormatting({
      ref: area,
      rules: [
        { type: "cellIs", operator: "equal", formulae: [`"${ABSENT_WORD}"`], priority: 1, style: { fill: { type: "pattern", pattern: "solid", bgColor: { argb: "FFFECACA" } }, font: { color: { argb: "FF991B1B" }, bold: true } } },
        { type: "cellIs", operator: "equal", formulae: [`"${PRESENT_WORD}"`], priority: 2, style: { fill: { type: "pattern", pattern: "solid", bgColor: { argb: "FFD1FAE5" } }, font: { color: { argb: "FF065F46" } } } },
      ],
    });
  }

  sheet.getColumn(1).width = 5;
  sheet.getColumn(2).width = 28;
  sheet.getColumn(3).width = 16;
  for (let col = firstDate; col <= lastDate; col += 1) sheet.getColumn(col).width = 13;
  sheet.getColumn(absencesCol).width = 16;
  sheet.getColumn(lecturesCol).width = 18;
  sheet.getColumn(rateCol).width = 14;
  if (students.length > 0) sheet.autoFilter = { from: { row: 2, column: 1 }, to: { row: students.length + 2, column: totalCols } };

  /* ورقة الملخص: ترتيب تنازلي بعدد الغيابات. */
  const summary = workbook.addWorksheet("ملخص الغياب", { views: [{ rightToLeft: true }] });
  summary.columns = [
    { header: "اسم الطالب", key: "name", width: 28 },
    { header: "الرقم الجامعي", key: "number", width: 16 },
    { header: "عدد المحاضرات التي غاب فيها", key: "absences", width: 26 },
    { header: "منها متأخر (يُحسب غياباً)", key: "late", width: 24 },
    { header: "المحاضرات المسجَّلة", key: "recorded", width: 20 },
  ];
  summary.getRow(1).font = { bold: true };
  summary.getRow(1).alignment = { horizontal: "center", wrapText: true };
  summary.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF3C7" } };
  const rows = students.map((student) => {
    let absent = 0;
    let late = 0;
    let recorded = 0;
    for (const item of sheets) {
      const status = item.marks.find((mark) => mark.studentId === student.id)?.status;
      if (!status) continue;
      recorded += 1;
      if (status === "absent") absent += 1;
      if (status === "late") late += 1;
    }
    return { name: student.name, number: student.studentNumber, absences: absent + late, late, recorded };
  });
  rows.sort((a, b) => b.absences - a.absences || a.name.localeCompare(b.name, "ar"));
  rows.forEach((row) => summary.addRow(row));
  summary.addRow({});
  summary.addRow({ name: "ملاحظة: الطالب المتأخر يُعامَل غائباً في هذا السجل." }).font = { italic: true, color: { argb: "FF64748B" } };

  const written = await workbook.xlsx.writeBuffer();
  const safe = `${courseCode || "course"}-${section.name?.trim() || section.code}`.replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 60);
  return { buffer: Buffer.from(written as ArrayBuffer), fileName: `attendance-${safe}.xlsx` };
}
