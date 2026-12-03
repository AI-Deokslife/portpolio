import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

export type Body = Record<string, unknown>;

export async function body(c: Context): Promise<Body> {
  try {
    const b = await c.req.json();
    if (b && typeof b === "object" && !Array.isArray(b)) return b as Body;
  } catch {
    /* fallthrough */
  }
  throw new HTTPException(400, { message: "요청 형식이 올바르지 않습니다." });
}

const bad = (message: string) => new HTTPException(400, { message });

export function str(
  v: unknown,
  label: string,
  opts: { max?: number; pattern?: RegExp; optional?: false } = {},
): string {
  if (typeof v !== "string" || v.trim() === "") throw bad(`${label}을(를) 입력해 주세요.`);
  const s = v.trim();
  if (opts.max && s.length > opts.max) throw bad(`${label}은(는) ${opts.max}자 이하로 입력해 주세요.`);
  if (opts.pattern && !opts.pattern.test(s)) throw bad(`${label} 형식이 올바르지 않습니다.`);
  return s;
}

export function optStr(v: unknown, label: string, max: number): string {
  if (v == null) return "";
  if (typeof v !== "string") throw bad(`${label} 형식이 올바르지 않습니다.`);
  const s = v.trim();
  if (s.length > max) throw bad(`${label}은(는) ${max}자 이하로 입력해 주세요.`);
  return s;
}

export function int(v: unknown, label: string, min: number, max: number): number {
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < min || n > max) {
    throw bad(`${label} 값이 올바르지 않습니다.`);
  }
  return n;
}

/** http/https 주소만 허용. 빈 값이면 null */
export function optUrl(v: unknown, label: string): string | null {
  if (v == null || v === "") return null;
  if (typeof v !== "string") throw bad(`${label} 형식이 올바르지 않습니다.`);
  const s = v.trim();
  if (!s) return null;
  if (s.length > 500) throw bad(`${label}이(가) 너무 깁니다.`);
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
    return u.toString();
  } catch {
    throw bad(`${label}은(는) http:// 또는 https:// 로 시작하는 주소여야 합니다.`);
  }
}

/** 문자열 목록 (태그 등). 중복 제거, 개수·길이 제한 */
export function strList(v: unknown, label: string, maxItems = 15, maxLen = 30): string[] {
  if (v == null) return [];
  if (!Array.isArray(v)) throw bad(`${label} 형식이 올바르지 않습니다.`);
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== "string") throw bad(`${label} 형식이 올바르지 않습니다.`);
    const s = item.trim();
    if (!s) continue;
    if (s.length > maxLen) throw bad(`${label} 항목은 ${maxLen}자 이하로 입력해 주세요.`);
    if (!out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  if (out.length > maxItems) throw bad(`${label}은(는) ${maxItems}개까지 입력할 수 있습니다.`);
  return out;
}

export function bool(v: unknown): boolean {
  return v === true || v === 1 || v === "1" || v === "true";
}
