import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../env";
import { isStaff } from "../env";
import { requireStaff } from "../auth";
import { body, bool, int, optStr, str } from "../lib/validate";
import { CARD_SELECT, toCard, type CardRow } from "./archive";

/**
 * 전시 컬렉션: 축제 전시작, 이달의 작품 등.
 * 승인된 작품만 담기고, 나중에 공개가 중단된 작품은 공개 화면에서 자동으로 빠진다.
 */
export const collectionRoutes = new Hono<AppEnv>();

type Kind = "festival" | "monthly" | "custom";
const KINDS: Kind[] = ["festival", "monthly", "custom"];

interface CollectionRow {
  id: number;
  title: string;
  kind: Kind;
  description: string;
  is_public: number;
  slide_seconds: number;
  created_at: string;
  updated_at: string;
  item_count?: number;
  cover_id?: string | null;
}

const toCollection = (c: CollectionRow) => ({
  id: c.id,
  title: c.title,
  kind: c.kind,
  description: c.description,
  isPublic: !!c.is_public,
  slideSeconds: c.slide_seconds,
  createdAt: c.created_at,
  updatedAt: c.updated_at,
  itemCount: c.item_count ?? 0,
  coverId: c.cover_id ?? null,
});

/** 공개 화면에서 보이는 (승인된) 작품 수와 첫 작품 표지 */
const LIST_SELECT = `
  SELECT c.*,
         (SELECT COUNT(*) FROM collection_items ci JOIN works w ON w.id = ci.work_id
           WHERE ci.collection_id = c.id AND w.status = 'approved') AS item_count,
         (SELECT f.id FROM collection_items ci JOIN works w ON w.id = ci.work_id
            JOIN work_files f ON f.work_id = w.id AND f.kind = 'cover'
           WHERE ci.collection_id = c.id AND w.status = 'approved'
           ORDER BY ci.sort_order LIMIT 1) AS cover_id
    FROM collections c`;

/**
 * 전시·인쇄용 작품 목록. 교사가 로그인한 화면(축제 TV, 인쇄 카드)도 외부인이 보므로
 * 로그인 여부와 관계없이 항상 가린 이름을 쓴다.
 */
async function collectionWorks(db: D1Database, id: number) {
  const { results } = await db
    .prepare(
      `${CARD_SELECT.replace("SELECT w.id,", "SELECT w.description, w.demo_url, ci.sort_order, w.id,")}
       JOIN collection_items ci ON ci.work_id = w.id AND ci.collection_id = ?
      WHERE w.status = 'approved'
      ORDER BY ci.sort_order, ci.rowid`,
    )
    .bind(id)
    .all<CardRow & { description: string; demo_url: string | null }>();
  return results.map((w) => ({
    ...toCard(w, false),
    summary: w.description.length > 140 ? w.description.slice(0, 140) + "…" : w.description,
    hasDemo: !!w.demo_url,
  }));
}

/* ---------- 공개 ---------- */

collectionRoutes.get("/collections", async (c) => {
  const { results } = await c.env.DB.prepare(
    `${LIST_SELECT} WHERE c.is_public = 1 ORDER BY c.created_at DESC, c.id DESC LIMIT 100`,
  ).all<CollectionRow>();
  return c.json({ collections: results.filter((r) => (r.item_count ?? 0) > 0).map(toCollection) });
});

collectionRoutes.get("/collections/:id{[0-9]+}", async (c) => {
  const staff = isStaff(c.get("user"));
  const row = await c.env.DB.prepare(`${LIST_SELECT} WHERE c.id = ?`)
    .bind(Number(c.req.param("id")))
    .first<CollectionRow>();
  if (!row || (!row.is_public && !staff)) throw new HTTPException(404, { message: "컬렉션을 찾을 수 없습니다." });
  return c.json({ collection: toCollection(row), works: await collectionWorks(c.env.DB, row.id) });
});

/** 첫 화면용: 가장 최근에 만든 공개 "이달의 작품" */
collectionRoutes.get("/featured", async (c) => {
  const { results } = await c.env.DB.prepare(
    `${LIST_SELECT} WHERE c.is_public = 1 AND c.kind = 'monthly' ORDER BY c.created_at DESC, c.id DESC LIMIT 5`,
  ).all<CollectionRow>();
  const row = results.find((r) => (r.item_count ?? 0) > 0);
  if (!row) return c.json({ collection: null, works: [] });
  return c.json({ collection: toCollection(row), works: (await collectionWorks(c.env.DB, row.id)).slice(0, 8) });
});

/* ---------- 관리 (교사) ---------- */

collectionRoutes.get("/admin/collections", async (c) => {
  requireStaff(c);
  const { results } = await c.env.DB.prepare(
    `SELECT c.*, (SELECT COUNT(*) FROM collection_items ci WHERE ci.collection_id = c.id) AS item_count,
            NULL AS cover_id
       FROM collections c ORDER BY c.created_at DESC, c.id DESC`,
  ).all<CollectionRow>();
  return c.json({ collections: results.map(toCollection) });
});

/** 편집용: 공개 중단된 작품도 표시해서 교사가 정리할 수 있게 */
collectionRoutes.get("/admin/collections/:id{[0-9]+}", async (c) => {
  requireStaff(c);
  const id = Number(c.req.param("id"));
  const row = await c.env.DB.prepare("SELECT c.*, 0 AS item_count FROM collections c WHERE id = ?")
    .bind(id)
    .first<CollectionRow>();
  if (!row) throw new HTTPException(404, { message: "컬렉션을 찾을 수 없습니다." });
  const { results } = await c.env.DB.prepare(
    `${CARD_SELECT.replace("SELECT w.id,", "SELECT w.status, w.id,")}
       JOIN collection_items ci ON ci.work_id = w.id AND ci.collection_id = ?
      ORDER BY ci.sort_order, ci.rowid`,
  )
    .bind(id)
    .all<CardRow & { status: string }>();
  return c.json({
    collection: toCollection({ ...row, item_count: results.length }),
    works: results.map((w) => ({ ...toCard(w, true), status: w.status })),
  });
});

function readCollection(b: Record<string, unknown>) {
  const kind = (b.kind ?? "custom") as Kind;
  if (!KINDS.includes(kind)) throw new HTTPException(400, { message: "컬렉션 종류가 올바르지 않습니다." });
  return {
    title: str(b.title, "제목", { max: 60 }),
    kind,
    description: optStr(b.description, "설명", 500),
    isPublic: b.isPublic === undefined ? true : bool(b.isPublic),
    slideSeconds: b.slideSeconds === undefined ? 10 : int(b.slideSeconds, "슬라이드 시간", 3, 120),
  };
}

collectionRoutes.post("/admin/collections", async (c) => {
  const user = requireStaff(c);
  const f = readCollection(await body(c));
  const r = await c.env.DB.prepare(
    `INSERT INTO collections (title, kind, description, is_public, slide_seconds, created_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now')) RETURNING id`,
  )
    .bind(f.title, f.kind, f.description, f.isPublic ? 1 : 0, f.slideSeconds, user.id)
    .first<{ id: number }>();
  return c.json({ id: r!.id });
});

collectionRoutes.put("/admin/collections/:id{[0-9]+}", async (c) => {
  requireStaff(c);
  const id = Number(c.req.param("id"));
  const f = readCollection(await body(c));
  const r = await c.env.DB.prepare(
    `UPDATE collections SET title = ?, kind = ?, description = ?, is_public = ?, slide_seconds = ?, updated_at = datetime('now')
      WHERE id = ?`,
  )
    .bind(f.title, f.kind, f.description, f.isPublic ? 1 : 0, f.slideSeconds, id)
    .run();
  if (!r.meta.changes) throw new HTTPException(404, { message: "컬렉션을 찾을 수 없습니다." });
  return c.json({ ok: true });
});

collectionRoutes.delete("/admin/collections/:id{[0-9]+}", async (c) => {
  requireStaff(c);
  await c.env.DB.prepare("DELETE FROM collections WHERE id = ?").bind(Number(c.req.param("id"))).run();
  return c.json({ ok: true });
});

/** 작품 목록을 순서대로 통째로 저장. 새로 넣는 작품은 승인된 것만 가능 */
collectionRoutes.put("/admin/collections/:id{[0-9]+}/items", async (c) => {
  requireStaff(c);
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const exists = await db.prepare("SELECT 1 FROM collections WHERE id = ?").bind(id).first();
  if (!exists) throw new HTTPException(404, { message: "컬렉션을 찾을 수 없습니다." });
  const b = await body(c);
  if (!Array.isArray(b.workIds) || b.workIds.length > 200) {
    throw new HTTPException(400, { message: "작품은 200개까지 담을 수 있습니다." });
  }
  const ids = [...new Set(b.workIds.map((v) => int(v, "작품", 1, Number.MAX_SAFE_INTEGER)))];
  if (ids.length) {
    const { results: current } = await db
      .prepare("SELECT work_id FROM collection_items WHERE collection_id = ?")
      .bind(id)
      .all<{ work_id: number }>();
    const already = new Set(current.map((r) => r.work_id));
    const added = ids.filter((w) => !already.has(w));
    if (added.length) {
      const { results: ok } = await db
        .prepare(`SELECT id FROM works WHERE status = 'approved' AND id IN (${added.map(() => "?").join(",")})`)
        .bind(...added)
        .all<{ id: number }>();
      if (ok.length !== added.length) throw new HTTPException(400, { message: "승인된(공개 중인) 작품만 담을 수 있습니다." });
    }
  }
  await db.batch([
    db.prepare("DELETE FROM collection_items WHERE collection_id = ?").bind(id),
    ...ids.map((w, i) =>
      db.prepare("INSERT INTO collection_items (collection_id, work_id, sort_order) VALUES (?, ?, ?)").bind(id, w, i),
    ),
    db.prepare("UPDATE collections SET updated_at = datetime('now') WHERE id = ?").bind(id),
  ]);
  return c.json({ ok: true });
});
