/**
 * CSV 또는 엑셀에서 복사한 표(탭 구분)를 2차원 배열로 바꾼다.
 * 따옴표로 감싼 값과 그 안의 구분자·줄바꿈을 처리한다.
 */
export function parseTable(text: string): string[][] {
  const src = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const firstLine = src.split("\n", 1)[0] ?? "";
  const delim = firstLine.includes("\t") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n") {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((r) => r.some((c) => c !== ""));
}

export interface StudentRow {
  line: number;
  loginId: string;
  name: string;
  admissionYear: number;
  studentNo: number;
  password?: string;
}

/**
 * 학생 일괄 등록 표: 로그인ID, 이름, 입학년도, 번호, [임시비밀번호]
 * 첫 줄이 제목 줄이면 건너뛴다.
 */
export function parseStudentRows(text: string): { rows: StudentRow[]; errors: string[] } {
  const table = parseTable(text);
  const rows: StudentRow[] = [];
  const errors: string[] = [];
  table.forEach((cols, idx) => {
    const line = idx + 1;
    if (idx === 0 && !/^\d{4}$/.test(cols[2] ?? "")) return; // 제목 줄
    const [loginId = "", name = "", year = "", no = "", password = ""] = cols;
    const admissionYear = Number(year);
    const studentNo = Number(no);
    if (!/^[A-Za-z0-9._-]{3,30}$/.test(loginId)) errors.push(`${line}행: 로그인ID는 영문·숫자 3~30자여야 합니다 (${loginId})`);
    else if (!name || name.length > 30) errors.push(`${line}행: 이름이 비어 있거나 너무 깁니다`);
    else if (!Number.isInteger(admissionYear) || admissionYear < 2000 || admissionYear > 2100)
      errors.push(`${line}행: 입학년도가 올바르지 않습니다 (${year})`);
    else if (!Number.isInteger(studentNo) || studentNo < 1 || studentNo > 999)
      errors.push(`${line}행: 번호가 올바르지 않습니다 (${no})`);
    else rows.push({ line, loginId, name, admissionYear, studentNo, password: password || undefined });
  });
  return { rows, errors };
}
