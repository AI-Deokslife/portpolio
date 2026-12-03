export const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20MB

export type FileKind = "cover" | "screenshot" | "video" | "source";

export const MAX_PER_KIND: Record<FileKind, number> = {
  cover: 1,
  screenshot: 10,
  video: 1,
  source: 1,
};

/** 종류별 허용 형식. 확장자와 실제 파일 내용(시그니처)을 함께 확인한다. */
const FORMATS: Record<string, { ext: string[]; mime: string; sniff: (b: Uint8Array) => boolean }> = {
  png: { ext: ["png"], mime: "image/png", sniff: (b) => starts(b, [0x89, 0x50, 0x4e, 0x47]) },
  jpeg: { ext: ["jpg", "jpeg"], mime: "image/jpeg", sniff: (b) => starts(b, [0xff, 0xd8, 0xff]) },
  gif: { ext: ["gif"], mime: "image/gif", sniff: (b) => starts(b, [0x47, 0x49, 0x46, 0x38]) },
  webp: {
    ext: ["webp"],
    mime: "image/webp",
    sniff: (b) => starts(b, [0x52, 0x49, 0x46, 0x46]) && ascii(b, 8, 4) === "WEBP",
  },
  mp4: { ext: ["mp4", "m4v"], mime: "video/mp4", sniff: (b) => ascii(b, 4, 4) === "ftyp" },
  webm: { ext: ["webm"], mime: "video/webm", sniff: (b) => starts(b, [0x1a, 0x45, 0xdf, 0xa3]) },
  zip: {
    ext: ["zip"],
    mime: "application/zip",
    sniff: (b) => starts(b, [0x50, 0x4b, 0x03, 0x04]) || starts(b, [0x50, 0x4b, 0x05, 0x06]),
  },
};

const KIND_FORMATS: Record<FileKind, string[]> = {
  cover: ["png", "jpeg", "gif", "webp"],
  screenshot: ["png", "jpeg", "gif", "webp"],
  video: ["mp4", "webm"],
  source: ["zip"],
};

export const KIND_ACCEPT: Record<FileKind, string> = {
  cover: ".png,.jpg,.jpeg,.gif,.webp",
  screenshot: ".png,.jpg,.jpeg,.gif,.webp",
  video: ".mp4,.m4v,.webm",
  source: ".zip",
};

function starts(b: Uint8Array, sig: number[]): boolean {
  return sig.every((v, i) => b[i] === v);
}
function ascii(b: Uint8Array, offset: number, len: number): string {
  return String.fromCharCode(...b.slice(offset, offset + len));
}

export function isFileKind(k: unknown): k is FileKind {
  return k === "cover" || k === "screenshot" || k === "video" || k === "source";
}

/** 허용된 파일이면 저장할 MIME 형식을, 아니면 오류 메시지를 돌려준다. */
export function checkFile(
  kind: FileKind,
  filename: string,
  size: number,
  head: Uint8Array,
): { ok: true; mime: string } | { ok: false; error: string } {
  if (size <= 0) return { ok: false, error: "빈 파일입니다." };
  if (size > MAX_FILE_SIZE) return { ok: false, error: "파일은 20MB 이하만 올릴 수 있습니다." };
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  for (const name of KIND_FORMATS[kind]) {
    const f = FORMATS[name];
    if (f.ext.includes(ext)) {
      if (!f.sniff(head)) return { ok: false, error: "파일 내용이 확장자와 맞지 않습니다." };
      return { ok: true, mime: f.mime };
    }
  }
  return { ok: false, error: `이 항목에는 ${KIND_ACCEPT[kind]} 파일만 올릴 수 있습니다.` };
}

/** Content-Disposition 헤더 (한글 파일명 지원) */
/** asciiName: 한글 이름(filename*)을 못 읽는 프로그램용 영문 이름 */
export function contentDisposition(type: "inline" | "attachment", filename: string, asciiName?: string): string {
  const fallback = (asciiName ?? filename).replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}
