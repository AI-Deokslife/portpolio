/**
 * 메모리에 다 올리지 않고 바로바로 내보내는 zip 만들기 (압축 없음, STORE 방식).
 * 이미지·영상·zip은 이미 압축되어 있어 다시 압축해도 거의 줄지 않으므로 STORE가 빠르고 안전하다.
 * - 한글 파일 이름: UTF-8 플래그(bit 11)
 * - 크기를 미리 몰라도 되도록 data descriptor(bit 3) 사용
 * - ZIP64는 쓰지 않으므로 전체 4GB 미만, 파일 65,535개 미만으로 제한
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array, crc = 0): number {
  let c = ~crc >>> 0;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

export const ZIP_MAX_BYTES = 3.5 * 1024 * 1024 * 1024;
const LIMIT = 0xffffffff;
const enc = new TextEncoder();

function dosDateTime(d: Date) {
  // KST 기준 시각으로 기록 (zip에는 시간대 정보가 없다)
  const k = new Date(d.getTime() + 9 * 3600 * 1000);
  const time = (k.getUTCHours() << 11) | (k.getUTCMinutes() << 5) | Math.floor(k.getUTCSeconds() / 2);
  const date = ((k.getUTCFullYear() - 1980) << 9) | ((k.getUTCMonth() + 1) << 5) | k.getUTCDate();
  return { time, date };
}

interface Central {
  name: Uint8Array;
  crc: number;
  size: number;
  offset: number;
  time: number;
  date: number;
}

export type ZipSource = Uint8Array | string | ReadableStream<Uint8Array>;

export class ZipWriter {
  private offset = 0;
  private entries: Central[] = [];
  private names = new Set<string>();
  private now = dosDateTime(new Date());

  constructor(private out: WritableStreamDefaultWriter<Uint8Array>) {}

  private async write(b: Uint8Array) {
    await this.out.write(b);
    this.offset += b.length;
    if (this.offset > LIMIT) throw new Error("zip 파일이 4GB를 넘습니다.");
  }

  /** 같은 이름이 있으면 "이름 (2).확장자"로 바꾼다 */
  private uniqueName(path: string) {
    let name = path;
    for (let i = 2; this.names.has(name); i++) {
      const dot = path.lastIndexOf(".");
      name = dot > path.lastIndexOf("/") ? `${path.slice(0, dot)} (${i})${path.slice(dot)}` : `${path} (${i})`;
    }
    this.names.add(name);
    return name;
  }

  async add(path: string, source: ZipSource) {
    if (this.entries.length >= 65534) throw new Error("zip에 넣을 수 있는 파일 수를 넘었습니다.");
    const name = enc.encode(this.uniqueName(path));
    const { time, date } = this.now;
    const offset = this.offset;

    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true);
    h.setUint16(4, 20, true);
    h.setUint16(6, 0x0808, true);
    h.setUint16(8, 0, true);
    h.setUint16(10, time, true);
    h.setUint16(12, date, true);
    // crc·크기는 0 (data descriptor에 기록)
    h.setUint16(26, name.length, true);
    await this.write(new Uint8Array(h.buffer));
    await this.write(name);

    let crc = 0;
    let size = 0;
    if (source instanceof ReadableStream) {
      const reader = source.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        crc = crc32(value, crc);
        size += value.length;
        await this.write(value);
      }
    } else {
      const data = typeof source === "string" ? enc.encode(source) : source;
      crc = crc32(data);
      size = data.length;
      await this.write(data);
    }

    const d = new DataView(new ArrayBuffer(16));
    d.setUint32(0, 0x08074b50, true);
    d.setUint32(4, crc, true);
    d.setUint32(8, size, true);
    d.setUint32(12, size, true);
    await this.write(new Uint8Array(d.buffer));
    this.entries.push({ name, crc, size, offset, time, date });
  }

  async finish() {
    const start = this.offset;
    for (const e of this.entries) {
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true);
      c.setUint16(4, 20, true);
      c.setUint16(6, 20, true);
      c.setUint16(8, 0x0808, true);
      c.setUint16(10, 0, true);
      c.setUint16(12, e.time, true);
      c.setUint16(14, e.date, true);
      c.setUint32(16, e.crc, true);
      c.setUint32(20, e.size, true);
      c.setUint32(24, e.size, true);
      c.setUint16(28, e.name.length, true);
      c.setUint32(42, e.offset, true);
      await this.write(new Uint8Array(c.buffer));
      await this.write(e.name);
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, this.entries.length, true);
    end.setUint16(10, this.entries.length, true);
    end.setUint32(12, this.offset - start, true);
    end.setUint32(16, start, true);
    await this.write(new Uint8Array(end.buffer));
    await this.out.close();
  }
}

/**
 * zip 응답을 만든다. build 안에서 zip.add(...)로 파일을 넣으면 받는 쪽으로 바로 흘러간다.
 * 중간에 오류가 나면 스트림을 끊어서, 깨진 zip이 완성된 것처럼 보이지 않게 한다.
 */
export function zipResponse(
  ctx: { waitUntil(p: Promise<unknown>): void },
  filename: string,
  disposition: string,
  build: (zip: ZipWriter) => Promise<void>,
): Response {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const zip = new ZipWriter(writer);
  ctx.waitUntil(
    (async () => {
      try {
        await build(zip);
        await zip.finish();
      } catch (e) {
        console.error("zip 생성 실패", filename, e);
        await writer.abort(e).catch(() => {});
      }
    })(),
  );
  return new Response(readable, {
    headers: {
      "content-type": "application/zip",
      "content-disposition": disposition,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

/** zip 안 경로에 쓸 수 없는 문자 정리 */
export function safeName(s: string, max = 60): string {
  const cleaned = s
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, max);
  return cleaned || "untitled";
}
