export type StudentStatus = "enrolled" | "on_leave" | "graduated" | "withdrawn";
export type StatusOverride = "auto" | StudentStatus;

export interface SchoolSettings {
  programYears: number; // 3년제
  startMonth: number; // 학년도 시작 월 (3월)
}

/** 한국 시간 기준 현재 학년도. 예: 2027년 2월 → 2026학년도 */
export function currentSchoolYear(settings: SchoolSettings, now: Date = new Date()): number {
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = kst.getUTCMonth() + 1;
  return m >= settings.startMonth ? y : y - 1;
}

/**
 * 학생의 현재 상태와 학년.
 * 학년 = 학년도 − 기준 입학년도 + 1, 수업연한을 넘으면 졸업.
 * 입학 전(신입생 사전 등록)은 1학년으로 본다.
 */
export function studentStanding(
  baseAdmissionYear: number,
  override: StatusOverride,
  schoolYear: number,
  settings: SchoolSettings,
): { status: StudentStatus; grade: number } {
  const computed = schoolYear - baseAdmissionYear + 1;
  const grade = Math.min(Math.max(computed, 1), settings.programYears);
  if (override !== "auto") return { status: override, grade };
  if (computed > settings.programYears) return { status: "graduated", grade };
  return { status: "enrolled", grade };
}

export const STATUS_LABEL: Record<StudentStatus, string> = {
  enrolled: "재학",
  on_leave: "휴학",
  graduated: "졸업",
  withdrawn: "자퇴",
};
