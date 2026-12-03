import { describe, expect, it } from "vitest";
import { maskName, publicName } from "../worker/lib/mask";
import { currentSchoolYear, studentStanding } from "../worker/lib/school";
import { parseStudentRows, parseTable } from "../worker/lib/csv";
import { checkFile, contentDisposition, MAX_FILE_SIZE } from "../worker/lib/files";
import { hashPassword, validateNewPassword, verifyPassword } from "../worker/lib/password";
import { youtubeId } from "../shared/youtube";

const S = { programYears: 3, startMonth: 3 };

describe("이름 마스킹", () => {
  it("첫 글자만 남긴다", () => {
    expect(maskName("김민수")).toBe("김○○");
    expect(maskName("이준")).toBe("이○");
    expect(maskName("남궁민수")).toBe("남○○○");
    expect(maskName("하")).toBe("하○");
  });
  it("공개 이름에 학생 코드를 붙인다", () => {
    expect(publicName("김민수", 2025, 7)).toBe("김○○ (2025-07)");
  });
});

describe("학년도·학년 계산", () => {
  it("3월 1일(한국 시간) 기준으로 학년도가 바뀐다", () => {
    expect(currentSchoolYear(S, new Date("2027-02-28T14:59:00Z"))).toBe(2026); // 2/28 23:59 KST
    expect(currentSchoolYear(S, new Date("2027-02-28T15:00:00Z"))).toBe(2027); // 3/1 00:00 KST
  });
  it("입학년도로 학년과 졸업을 계산한다", () => {
    expect(studentStanding(2026, "auto", 2026, S)).toEqual({ status: "enrolled", grade: 1 });
    expect(studentStanding(2024, "auto", 2026, S)).toEqual({ status: "enrolled", grade: 3 });
    expect(studentStanding(2023, "auto", 2026, S).status).toBe("graduated");
  });
  it("입학 전 사전 등록은 1학년으로 본다", () => {
    expect(studentStanding(2027, "auto", 2026, S)).toEqual({ status: "enrolled", grade: 1 });
  });
  it("교사가 지정한 상태가 우선한다", () => {
    expect(studentStanding(2025, "on_leave", 2026, S).status).toBe("on_leave");
    expect(studentStanding(2023, "enrolled", 2026, S)).toEqual({ status: "enrolled", grade: 3 });
  });
});

describe("학생 일괄 등록 표", () => {
  it("엑셀 복사(탭)와 CSV를 모두 읽는다", () => {
    expect(parseTable("a\tb\nc\td")).toEqual([["a", "b"], ["c", "d"]]);
    expect(parseTable('a,"b,c"\r\nd,"e ""x"""')).toEqual([["a", "b,c"], ["d", 'e "x"']]);
  });
  it("제목 줄을 건너뛰고 잘못된 행을 알려 준다", () => {
    const { rows, errors } = parseStudentRows("로그인ID,이름,입학년도,번호\ns001,김민수,2026,1\ns002,,2026,2\nbad id,이준,2026,3");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ loginId: "s001", name: "김민수", admissionYear: 2026, studentNo: 1 });
    expect(errors).toHaveLength(2);
  });
});

describe("파일 검사", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
  it("확장자와 내용이 맞으면 통과", () => {
    expect(checkFile("cover", "a.PNG", 100, png)).toEqual({ ok: true, mime: "image/png" });
    expect(checkFile("source", "src.zip", 100, zip)).toEqual({ ok: true, mime: "application/zip" });
  });
  it("가짜 확장자·허용되지 않은 형식·20MB 초과는 거부", () => {
    expect(checkFile("cover", "a.png", 100, new TextEncoder().encode("<html>")).ok).toBe(false);
    expect(checkFile("source", "a.exe", 100, zip).ok).toBe(false);
    expect(checkFile("cover", "a.zip", 100, zip).ok).toBe(false);
    expect(checkFile("cover", "a.png", MAX_FILE_SIZE + 1, png).ok).toBe(false);
  });
  it("한글 파일명을 안전하게 헤더에 담는다", () => {
    const h = contentDisposition("attachment", '김민수 "소스".zip');
    expect(h).toContain("filename*=UTF-8''%EA%B9%80");
    expect(h).not.toContain('김');
  });
});

describe("비밀번호", () => {
  it("해시하고 검증한다", async () => {
    const h = await hashPassword("abc12345");
    expect(h.startsWith("pbkdf2$")).toBe(true);
    expect(await verifyPassword("abc12345", h)).toBe(true);
    expect(await verifyPassword("abc12346", h)).toBe(false);
  });
  it("약한 비밀번호를 거부한다", () => {
    expect(validateNewPassword("short1")).not.toBeNull();
    expect(validateNewPassword("onlyletters")).not.toBeNull();
    expect(validateNewPassword("letters123")).toBeNull();
  });
});

describe("유튜브 주소", () => {
  it("여러 형식에서 ID를 뽑는다", () => {
    expect(youtubeId("https://youtu.be/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(youtubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10")).toBe("dQw4w9WgXcQ");
    expect(youtubeId("https://youtube.com/shorts/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(youtubeId("https://evil.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(youtubeId("not a url")).toBeNull();
  });
});
