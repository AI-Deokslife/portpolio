import type { SchoolSettings, StudentStatus } from "./lib/school";

export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  /** 최초 관리자 생성용 비밀 값 (`wrangler secret put SETUP_TOKEN`) */
  SETUP_TOKEN?: string;
}

export type Role = "admin" | "teacher" | "student";

export interface StudentInfo {
  admissionYear: number;
  studentNo: number;
  code: string;
  status: StudentStatus;
  grade: number;
  /** 재학 중일 때만 작품을 등록·수정할 수 있다 */
  canWrite: boolean;
}

export interface CurrentUser {
  id: number;
  loginId: string;
  role: Role;
  mustChangePassword: boolean;
  /** 본인 실명 (본인에게만 내려간다) */
  name: string;
  student: StudentInfo | null;
}

export interface SchoolContext {
  settings: SchoolSettings;
  schoolYear: number;
}

export type AppEnv = {
  Bindings: Env;
  Variables: {
    user: CurrentUser | null;
    school: SchoolContext;
  };
};

export const isStaff = (u: CurrentUser | null): boolean => !!u && (u.role === "teacher" || u.role === "admin");
