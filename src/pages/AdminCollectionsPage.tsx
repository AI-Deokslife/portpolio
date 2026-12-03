import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  api,
  errorMessage,
  formatDate,
  KIND_LABEL,
  WORK_STATUS_LABEL,
  type Collection,
  type CollectionKind,
  type WorkCardData,
  type WorkStatus,
} from "../api";
import { Cover } from "../components";

interface FormState {
  title: string;
  kind: CollectionKind;
  description: string;
  isPublic: boolean;
  slideSeconds: number;
}

const EMPTY: FormState = { title: "", kind: "monthly", description: "", isPublic: true, slideSeconds: 10 };

function CollectionForm({
  initial,
  submitLabel,
  onSubmit,
}: {
  initial: FormState;
  submitLabel: string;
  onSubmit: (f: FormState) => Promise<void>;
}) {
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setF(initial), [initial]);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((x) => ({ ...x, [k]: v }));

  return (
    <form
      className="panel"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await onSubmit(f);
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="form-grid">
        <label>
          이름 *
          <input value={f.title} onChange={(e) => set("title", e.target.value)} maxLength={60} required placeholder="예: 2026 축제 전시작, 12월의 작품" />
        </label>
        <label>
          종류
          <select value={f.kind} onChange={(e) => set("kind", e.target.value as CollectionKind)}>
            {(Object.keys(KIND_LABEL) as CollectionKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <label>
          전시 모드 넘김 간격 (초)
          <input type="number" min={3} max={120} value={f.slideSeconds} onChange={(e) => set("slideSeconds", Number(e.target.value))} />
        </label>
      </div>
      <label>
        소개 글
        <textarea rows={3} value={f.description} onChange={(e) => set("description", e.target.value)} maxLength={500} />
      </label>
      <label className="check">
        <input type="checkbox" checked={f.isPublic} onChange={(e) => set("isPublic", e.target.checked)} />
        <span>
          전시관에 공개 <span className="muted small">(끄면 교사만 볼 수 있음 — 축제 준비 중일 때 유용)</span>
        </span>
      </label>
      {f.kind === "monthly" && <p className="muted small">가장 최근에 만든 공개 "이달의 작품"이 첫 화면 갤러리 위쪽에 나타납니다.</p>}
      {error && <p className="error">{error}</p>}
      <div>
        <button className="btn btn-primary" disabled={busy}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

/** 컬렉션 목록 + 새로 만들기 */
export function AdminCollectionsPage() {
  const navigate = useNavigate();
  const [list, setList] = useState<Collection[] | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    api
      .get<{ collections: Collection[] }>("/api/admin/collections")
      .then((r) => setList(r.collections))
      .catch((e) => setError(errorMessage(e)));
  }, []);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>전시 컬렉션</h1>
          <p className="muted small">이달의 작품, 축제 전시작처럼 승인된 작품을 골라 묶습니다. 전시 모드와 QR 카드 인쇄에 쓰입니다.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setCreating((v) => !v)}>
          {creating ? "닫기" : "+ 새 컬렉션"}
        </button>
      </div>
      {creating && (
        <CollectionForm
          initial={EMPTY}
          submitLabel="만들고 작품 담기"
          onSubmit={async (f) => {
            const r = await api.post<{ id: number }>("/api/admin/collections", f);
            navigate(`/admin/collections/${r.id}`);
          }}
        />
      )}
      {error && <p className="error">{error}</p>}
      {list?.length === 0 && <p className="center muted">아직 만든 컬렉션이 없습니다.</p>}
      <div className="list">
        {list?.map((c) => (
          <Link key={c.id} to={`/admin/collections/${c.id}`} className="list-item">
            <div className="list-body">
              <div className="row">
                <span className="tag tag-ai">{KIND_LABEL[c.kind]}</span>
                <strong>{c.title}</strong>
                {!c.isPublic && <span className="badge badge-draft">비공개</span>}
              </div>
              <div className="muted small">
                작품 {c.itemCount}개 · 수정 {formatDate(c.updatedAt)}
              </div>
            </div>
            <span className="muted">편집 →</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

type Item = WorkCardData & { status: WorkStatus };

/** 컬렉션 편집: 정보 수정, 작품 추가·순서 변경·빼기 */
export function AdminCollectionEditPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [collection, setCollection] = useState<Collection | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<WorkCardData[] | null>(null);

  const load = () =>
    api
      .get<{ collection: Collection; works: Item[] }>(`/api/admin/collections/${id}`)
      .then((r) => {
        setCollection(r.collection);
        setItems(r.works);
        setDirty(false);
      })
      .catch((e) => setError(errorMessage(e)));

  useEffect(() => {
    load();
    search("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function search(query: string) {
    try {
      const sp = new URLSearchParams({ page: "1" });
      if (query) sp.set("q", query);
      const r = await api.get<{ works: WorkCardData[] }>(`/api/works?${sp}`);
      setResults(r.works);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    setItems(next);
    setDirty(true);
  };

  async function saveItems() {
    setError("");
    setMessage("");
    try {
      await api.put(`/api/admin/collections/${id}/items`, { workIds: items.map((w) => w.id) });
      await load();
      setMessage("작품 목록을 저장했습니다.");
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  if (!collection) return <p className="center muted">{error || "불러오는 중…"}</p>;
  const inSet = new Set(items.map((w) => w.id));
  const hidden = items.filter((w) => w.status !== "approved").length;

  return (
    <div>
      <p className="small">
        <Link to="/admin/collections">← 컬렉션 목록</Link>
      </p>
      <div className="page-head">
        <h1>{collection.title}</h1>
        <div className="row">
          <Link className="btn" to={`/collections/${id}`}>
            보기
          </Link>
          <Link className="btn" to={`/exhibit/${id}`}>
            ▶ 전시 모드
          </Link>
          <Link className="btn" to={`/collections/${id}/print`}>
            QR 카드 인쇄
          </Link>
          <button
            className="btn btn-danger"
            onClick={async () => {
              if (!confirm("이 컬렉션을 삭제할까요? (작품 자체는 지워지지 않습니다)")) return;
              await api.del(`/api/admin/collections/${id}`);
              navigate("/admin/collections");
            }}
          >
            삭제
          </button>
        </div>
      </div>

      <details className="panel">
        <summary>
          <strong>컬렉션 정보 수정</strong> <span className="muted small">({KIND_LABEL[collection.kind]} · {collection.isPublic ? "공개" : "비공개"} · {collection.slideSeconds}초)</span>
        </summary>
        <CollectionForm
          initial={{
            title: collection.title,
            kind: collection.kind,
            description: collection.description,
            isPublic: collection.isPublic,
            slideSeconds: collection.slideSeconds,
          }}
          submitLabel="정보 저장"
          onSubmit={async (f) => {
            await api.put(`/api/admin/collections/${id}`, f);
            await load();
            setMessage("정보를 저장했습니다.");
          }}
        />
      </details>

      <div className="collection-editor">
        <section className="panel">
          <div className="page-head">
            <h2>담긴 작품 {items.length}개</h2>
            <button className="btn btn-primary" disabled={!dirty} onClick={saveItems}>
              {dirty ? "변경 내용 저장" : "저장됨"}
            </button>
          </div>
          {hidden > 0 && (
            <p className="notice notice-warn small">
              공개가 중단된 작품 {hidden}개는 전시 화면에 나오지 않습니다. 빼려면 '빼기' 후 저장하세요.
            </p>
          )}
          {message && <p className="success">{message}</p>}
          {error && <p className="error">{error}</p>}
          {items.length === 0 && <p className="muted">오른쪽(모바일은 아래)에서 작품을 골라 담으세요.</p>}
          <ol className="item-list">
            {items.map((w, i) => (
              <li key={w.id} className={w.status !== "approved" ? "inactive" : ""}>
                <span className="item-no">{i + 1}</span>
                <Cover id={w.coverId} alt="" />
                <div className="list-body">
                  <strong>{w.title}</strong>
                  <div className="muted small">
                    {w.author} · {w.grade}학년
                    {w.status !== "approved" && <span className="tag tag-warn">{WORK_STATUS_LABEL[w.status]}</span>}
                  </div>
                </div>
                <div className="item-actions">
                  <button className="btn btn-sm" onClick={() => move(i, -1)} disabled={i === 0} aria-label="위로">
                    ▲
                  </button>
                  <button className="btn btn-sm" onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label="아래로">
                    ▼
                  </button>
                  <button
                    className="btn btn-sm btn-danger"
                    onClick={() => {
                      setItems(items.filter((x) => x.id !== w.id));
                      setDirty(true);
                    }}
                  >
                    빼기
                  </button>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="panel">
          <h2>공개 작품에서 고르기</h2>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              search(q.trim());
            }}
          >
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="제목·기술·AI 도구" style={{ flex: 1, width: "auto" }} />
            <button className="btn">검색</button>
          </form>
          {results?.length === 0 && <p className="muted">검색 결과가 없습니다.</p>}
          <div className="item-list">
            {results?.map((w) => (
              <div key={w.id} className="pick">
                <Cover id={w.coverId} alt="" />
                <div className="list-body">
                  <strong>{w.title}</strong>
                  <div className="muted small">
                    {w.author} · {w.cohort}학번 {w.grade}학년
                  </div>
                </div>
                <button
                  className="btn btn-sm btn-accent"
                  disabled={inSet.has(w.id) || items.length >= 200}
                  onClick={() => {
                    setItems([...items, { ...w, status: "approved" }]);
                    setDirty(true);
                  }}
                >
                  {inSet.has(w.id) ? "담김" : "+ 담기"}
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
