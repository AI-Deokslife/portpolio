import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage, formatDate, type WorkDetail } from "../api";
import { Cover } from "../components";
import { useAuth } from "../auth";
import { youtubeId } from "../../shared/youtube";

interface PendingWork {
  id: number;
  title: string;
  submittedAt: string | null;
  isResubmission: boolean;
  grade: number;
  author: string;
  code: string;
  coverId: string | null;
  classLabel: string | null;
  isMyClass: boolean;
  coauthors: number;
}

export default function ReviewsPage() {
  const { multiClass } = useAuth();
  const [works, setWorks] = useState<PendingWork[] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<Set<number>>(new Set());

  const load = () =>
    api
      .get<{ works: PendingWork[] }>("/api/admin/reviews")
      .then((r) => {
        setWorks(r.works);
        setPicked((p) => new Set([...p].filter((id) => r.works.some((w) => w.id === id))));
      })
      .catch((e) => setError(errorMessage(e)));

  useEffect(() => {
    load();
  }, []);

  return (
    <div>
      <div className="page-head">
        <h1>승인 대기 {works && <span className="count">{works.length}</span>}</h1>
      </div>
      {error && <p className="error">{error}</p>}
      {works?.length === 0 && <p className="center muted">승인을 기다리는 작품이 없습니다. 👍</p>}
      {works && works.length > 1 && (
        <BulkBar
          works={works}
          picked={picked}
          setPicked={setPicked}
          onDone={() => {
            setSelected(null);
            load();
          }}
        />
      )}
      <div className="review-layout">
        <div className="list">
          {works?.map((w) => (
            <div key={w.id} className="review-row">
              {works.length > 1 && (
                <input
                  type="checkbox"
                  className="review-pick"
                  aria-label={`${w.title} 선택`}
                  checked={picked.has(w.id)}
                  onChange={(e) =>
                    setPicked((p) => {
                      const n = new Set(p);
                      if (e.target.checked) n.add(w.id);
                      else n.delete(w.id);
                      return n;
                    })
                  }
                />
              )}
            <button
              className={`list-item selectable ${selected === w.id ? "selected" : ""}`}
              onClick={() => setSelected(w.id)}
            >
              <Cover id={w.coverId} alt={w.title} />
              <div className="list-body">
                <div className="card-title">{w.title}</div>
                <div className="muted small">
                  {w.author} ({w.code}){w.coauthors > 0 && ` 외 ${w.coauthors}명`} ·{" "}
                  {multiClass && w.classLabel ? w.classLabel : `${w.grade}학년`} · {formatDate(w.submittedAt)} 요청
                </div>
                {w.isMyClass && <span className="tag tag-ai">담당 반</span>}
                {w.isResubmission && <span className="tag tag-warn">변경 사항 재승인</span>}
              </div>
            </button>
            </div>
          ))}
        </div>
        {selected && (
          <ReviewPanel
            key={selected}
            id={selected}
            onDone={() => {
              setSelected(null);
              load();
            }}
          />
        )}
      </div>
    </div>
  );
}

function ReviewPanel({ id, onDone }: { id: number; onDone: () => void }) {
  const [work, setWork] = useState<WorkDetail | null>(null);
  const [checked, setChecked] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<{ work: WorkDetail }>(`/api/works/${id}`).then((r) => setWork(r.work)).catch((e) => setError(errorMessage(e)));
  }, [id]);

  async function review(result: "approved" | "rejected") {
    setBusy(true);
    setError("");
    try {
      await api.post(`/api/admin/works/${id}/review`, { result, reason, nameExposureChecked: checked });
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!work) return <div className="panel">{error || "불러오는 중…"}</div>;
  const yt = youtubeId(work.youtubeUrl);

  return (
    <div className="panel review-panel">
      <h2>{work.title}</h2>
      <p className="muted small">
        {work.authors.map((a) => `${a.name} (${a.code})${a.isOwner ? "" : " [공동]"}`).join(", ")} · <Link to={`/works/${id}`} target="_blank">상세 화면 새 창으로 열기</Link>
      </p>
      <dl className="dl">
        <dt>작품 설명</dt>
        <dd className="prewrap">{work.description}</dd>
        <dt>AI 도구</dt>
        <dd>{work.aiTools.join(", ")}</dd>
        <dt>AI 활용 과정</dt>
        <dd className="prewrap">{work.aiProcess}</dd>
        <dt>사용 기술</dt>
        <dd>{work.techTags.join(", ")}</dd>
        <dt>실행 링크 (공개)</dt>
        <dd>{work.demoUrl ? <a href={work.demoUrl} target="_blank" rel="noopener noreferrer">{work.demoUrl}</a> : "-"}</dd>
        <dt>유튜브 (공개)</dt>
        <dd>
          {work.youtubeUrl ? (
            <a href={work.youtubeUrl} target="_blank" rel="noopener noreferrer">
              {work.youtubeUrl}
            </a>
          ) : (
            "-"
          )}
          {work.youtubeUrl && !yt && <span className="error small"> (유튜브 주소로 인식되지 않음)</span>}
        </dd>
        <dt>GitHub (비공개)</dt>
        <dd>{work.githubUrl ?? "-"}</dd>
        <dt>첨부 파일</dt>
        <dd>
          {work.files.length === 0 && "-"}
          {work.files.map((f) => (
            <div key={f.id}>
              {f.kind} · {f.originalName} ·{" "}
              <a href={`/api/files/${f.id}/download`}>다운로드</a>
              {(f.kind === "cover" || f.kind === "screenshot") && (
                <div>
                  <img className="thumb" src={`/api/files/${f.id}`} alt="" />
                </div>
              )}
            </div>
          ))}
        </dd>
      </dl>

      <div className="checklist">
        <label className="check">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
          <span>
            <strong>실명 노출 확인함</strong> — 이미지·영상·공개 링크 주소·설명에 학생 실명이나 개인정보가 없습니다.
          </span>
        </label>
      </div>
      <label>
        반려 사유 <span className="muted small">(반려 시 필수, 학생에게 표시)</span>
        <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn btn-primary" disabled={busy || !checked} onClick={() => review("approved")}>
          승인 (공개)
        </button>
        <button className="btn btn-danger" disabled={busy || !reason.trim()} onClick={() => review("rejected")}>
          반려
        </button>
      </div>
    </div>
  );
}

/** 여러 작품 한꺼번에 승인·반려. 각 작품을 열어 보지 않아도 되도록 실명 확인 책임을 분명히 한다 */
function BulkBar({
  works,
  picked,
  setPicked,
  onDone,
}: {
  works: PendingWork[];
  picked: Set<number>;
  setPicked: (s: Set<number>) => void;
  onDone: () => void;
}) {
  const [checked, setChecked] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const allPicked = works.length > 0 && works.every((w) => picked.has(w.id));

  async function run(result: "approved" | "rejected") {
    const n = picked.size;
    if (!confirm(`선택한 ${n}개 작품을 ${result === "approved" ? "승인(공개)" : "반려"}할까요?`)) return;
    setBusy(true);
    setMsg("");
    try {
      const r = await api.post<{ done: number; skipped: number }>("/api/admin/works/bulk-review", {
        workIds: [...picked],
        result,
        reason,
        nameExposureChecked: checked,
      });
      setMsg(`${r.done}개 ${result === "approved" ? "승인" : "반려"}했습니다.${r.skipped ? ` (이미 처리된 ${r.skipped}개는 건너뜀)` : ""}`);
      setPicked(new Set());
      setChecked(false);
      setReason("");
      onDone();
    } catch (e) {
      setMsg(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`bulk-bar ${picked.size ? "active" : ""}`}>
      <label className="check">
        <input type="checkbox" checked={allPicked} onChange={(e) => setPicked(new Set(e.target.checked ? works.map((w) => w.id) : []))} />
        <span>
          전체 선택 <span className="muted small">({picked.size}/{works.length})</span>
        </span>
      </label>
      {picked.size > 0 && (
        <>
          <label className="check">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            <span>선택한 작품 모두 실명 노출 없음을 확인함</span>
          </label>
          <button className="btn btn-primary btn-sm" disabled={busy || !checked} onClick={() => run("approved")}>
            {picked.size}개 승인
          </button>
          <input className="bulk-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="반려 사유 (공통)" maxLength={1000} />
          <button className="btn btn-danger btn-sm" disabled={busy || !reason.trim()} onClick={() => run("rejected")}>
            {picked.size}개 반려
          </button>
        </>
      )}
      {msg && <span className="small">{msg}</span>}
    </div>
  );
}
