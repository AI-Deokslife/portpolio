export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "x-requested-with": "fetch" };
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(path, { method, headers, body: payload, credentials: "same-origin" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `요청에 실패했습니다 (${res.status})`);
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body ?? {}),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  del: <T>(path: string) => request<T>("DELETE", path),
};

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "알 수 없는 오류가 발생했습니다.");

/* ---------- 타입 ---------- */

export type Role = "admin" | "teacher" | "student";
export type StudentStatus = "enrolled" | "on_leave" | "graduated" | "withdrawn";
export type WorkStatus = "draft" | "pending" | "approved" | "rejected";
export type FileKind = "cover" | "screenshot" | "video" | "source";

export interface Me {
  id: number;
  loginId: string;
  role: Role;
  mustChangePassword: boolean;
  name: string;
  student: null | {
    admissionYear: number;
    studentNo: number;
    code: string;
    status: StudentStatus;
    grade: number;
    canWrite: boolean;
  };
}

export interface WorkCardData {
  id: number;
  title: string;
  techTags: string[];
  aiTools: string[];
  grade: number;
  cohort: number;
  author: string;
  coauthors: number;
  coverId: string | null;
}

export interface WorkFile {
  id: string;
  kind: FileKind;
  size: number;
  contentType: string;
  originalName: string | null;
}

export interface WorkDetail {
  id: number;
  title: string;
  description: string;
  aiTools: string[];
  aiProcess: string;
  techTags: string[];
  demoUrl: string | null;
  youtubeUrl: string | null;
  githubUrl: string | null;
  status: WorkStatus;
  schoolYear: number;
  grade: number;
  createdAt: string;
  approvedAt: string | null;
  authors: { code: string; name: string; isOwner: boolean }[];
  files: WorkFile[];
  hasSource: boolean;
  canDownload: boolean;
  canEdit: boolean;
  canStaffEdit: boolean;
  createdByTeacher: string | null;
  review: null | { result: string; reason: string | null; created_at: string; teacher_name: string | null };
  assignment: null | { id: number; title: string };
}

export const STATUS_LABEL: Record<StudentStatus, string> = {
  enrolled: "재학",
  on_leave: "휴학",
  graduated: "졸업",
  withdrawn: "자퇴",
};

export const WORK_STATUS_LABEL: Record<WorkStatus, string> = {
  draft: "작성 중",
  pending: "승인 대기",
  approved: "공개",
  rejected: "반려",
};

export const fileUrl = (id: string) => `/api/files/${id}`;
export const downloadUrl = (id: string) => `/api/files/${id}/download`;

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

export const formatDate = (s: string | null) => (s ? s.slice(0, 10).replace(/-/g, ".") : "");

export const standingLabel = (status: StudentStatus, grade: number) =>
  status === "enrolled" ? `재학 ${grade}학년` : STATUS_LABEL[status];

export type CollectionKind = "festival" | "monthly" | "custom";
export const KIND_LABEL: Record<CollectionKind, string> = {
  festival: "축제 전시",
  monthly: "이달의 작품",
  custom: "기획 전시",
};

export interface Collection {
  id: number;
  title: string;
  kind: CollectionKind;
  description: string;
  isPublic: boolean;
  slideSeconds: number;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
  coverId: string | null;
}

export interface CollectionWork extends WorkCardData {
  summary: string;
  hasDemo: boolean;
}

export interface Assignment {
  id: number;
  title: string;
  description: string;
  schoolYear: number;
  grade: number | null;
  dueDate: string | null;
  isOpen: boolean;
  createdAt: string;
  teacherName: string | null;
  counts: { total: number; approved: number; pending: number };
}
