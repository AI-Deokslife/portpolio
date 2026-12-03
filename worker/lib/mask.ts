/** 실명 마스킹: 첫 글자만 남긴다. 김민수 → 김○○ */
export function maskName(name: string): string {
  const chars = Array.from(name.trim());
  if (chars.length === 0) return "○";
  if (chars.length === 1) return chars[0] + "○";
  return chars[0] + "○".repeat(chars.length - 1);
}

/** 공개 주소용 학생 코드. 2025학번 7번 → 2025-07 */
export function studentCode(admissionYear: number, studentNo: number): string {
  return `${admissionYear}-${String(studentNo).padStart(2, "0")}`;
}

/** 외부에 보이는 이름. 같은 마스킹 이름 구분을 위해 학생 코드를 붙인다. */
export function publicName(name: string, admissionYear: number, studentNo: number): string {
  return `${maskName(name)} (${studentCode(admissionYear, studentNo)})`;
}
