import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, errorMessage, fileUrl, formatSize, type Assignment, type FileKind, type WorkDetail, type WorkFile } from "../api";
import { StatusBadge, TagInput } from "../components";

const AI_SUGGESTIONS = ["ChatGPT", "Claude", "Gemini", "GitHub Copilot", "Cursor", "Midjourney", "Suno"];
const TECH_SUGGESTIONS = ["Python", "JavaScript", "HTML/CSS", "React", "Java", "C", "Arduino", "Unity"];
const MAX = 20 * 1024 * 1024;

const FILE_SLOTS: { kind: FileKind; label: string; accept: string; help: string; multiple?: boolean }[] = [
  { kind: "cover", label: "대표 이미지 (필수)", accept: ".png,.jpg,.jpeg,.gif,.webp", help: "갤러리에 보이는 썸네일" },
  { kind: "screenshot", label: "스크린샷", accept: ".png,.jpg,.jpeg,.gif,.webp", help: "최대 10장", multiple: true },
  { kind: "video", label: "시연 영상 파일", accept: ".mp4,.m4v,.webm", help: "유튜브 링크가 있으면 생략 가능" },
  { kind: "source", label: "소스코드 (zip)", accept: ".zip", help: "본인과 교사만 받을 수 있습니다" },
];

interface Form {
  title: string;
  description: string;
  aiTools: string[];
  aiProcess: string;
  techTags: string[];
  demoUrl: string;
  githubUrl: string;
  youtubeUrl: string;
  coauthors: { code: string; name: string }[];
  assignmentId: number | null;
}

const EMPTY: Form = {
  title: "",
  description: "",
  aiTools: [],
  aiProcess: "",
  techTags: [],
  demoUrl: "",
  githubUrl: "",
  youtubeUrl: "",
  coauthors: [],
  assignmentId: null,
};

export default function WorkEditPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [form, setForm] = useState<Form>(EMPTY);
  const [work, setWork] = useState<WorkDetail | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [assignments, setAssignments] = useState<Assignment[]>([]);

  useEffect(() => {
    api
      .get<{ assignments: Assignment[] }>("/api/me/assignments")
      .then((r) => setAssignments(r.assignments))
      .catch(() => {});
  }, []);

  const load = async () => {
    if (!id) return;
    try {
      const { work: w } = await api.get<{ work: WorkDetail }>(`/api/works/${id}`);
      setWork(w);
      setForm({
        title: w.title,
        description: w.description,
        aiTools: w.aiTools,
        aiProcess: w.aiProcess,
        techTags: w.techTags,
        demoUrl: w.demoUrl ?? "",
        githubUrl: w.githubUrl ?? "",
        youtubeUrl: w.youtubeUrl ?? "",
        coauthors: w.authors.filter((a) => !a.isOwner).map((a) => ({ code: a.code, name: a.name })),
        assignmentId: w.assignment?.id ?? null,
      });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const payload = () => {
    const { coauthors, ...rest } = form;
    return { ...rest, coauthorCodes: coauthors.map((c) => c.code) };
  };
  const notifyResubmit = (r: { resubmitted?: boolean }) => {
    if (r.resubmitted) setMessage("파일이나 링크가 바뀌어 다시 승인 대기 상태가 되었습니다. 승인 전까지 비공개입니다.");
  };

  async function save(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (id) {
        const r = await api.put<{ resubmitted: boolean }>(`/api/me/works/${id}`, payload());
        await load();
        setMessage("저장했습니다.");
        notifyResubmit(r);
      } else {
        const r = await api.post<{ id: number }>("/api/me/works", payload());
        navigate(`/me/works/${r.id}/edit`, { replace: true });
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    setBusy(true);
    setError("");
    try {
      await api.put(`/api/me/works/${id}`, payload());
      await api.post(`/api/me/works/${id}/submit`);
      await load();
      setMessage("승인을 요청했습니다. 선생님이 확인하면 공개됩니다.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function action(fn: () => Promise<unknown>, after?: () => void) {
    setBusy(true);
    setError("");
    try {
      await fn();
      after ? after() : await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const status = work?.status;
  const editableForSubmit = status === "draft" || status === "rejected";

  return (
    <div className="edit">
      <div className="page-head">
        <h1>{id ? "작품 수정" : "새 작품 등록"}</h1>
        {status && <StatusBadge status={status} />}
      </div>

      {work?.review?.result === "rejected" && status === "rejected" && (
        <div className="notice notice-error">
          <strong>반려 사유:</strong> {work.review.reason}
          <div className="small">내용을 고친 뒤 다시 승인 요청하세요.</div>
        </div>
      )}
      {status === "approved" && (
        <div className="notice small">
          공개 중인 작품입니다. 글 내용 수정은 바로 반영되지만, <strong>링크나 파일을 바꾸면 다시 승인</strong>을 받아야 합니다.
        </div>
      )}
      <div className="notice notice-warn small">
        ⚠ 이름이 드러나지 않게 해 주세요: 파일 안의 이름, 코드 주석(작성자), 스크린샷 속 이름, 실명이 들어간 주소 등은 반려될 수
        있습니다.
      </div>

      <form className="panel" onSubmit={save}>
        <label>
          제목 *
          <input value={form.title} onChange={(e) => set("title", e.target.value)} maxLength={100} required />
        </label>
        <label>
          작품 설명 · 기획 의도 *
          <textarea
            rows={6}
            value={form.description}
            onChange={(e) => set("description", e.target.value)}
            placeholder="무엇을, 왜 만들었는지, 어떤 기능이 있는지 적어 주세요."
          />
        </label>
        {(assignments.length > 0 || work?.assignment) && (
          <label>
            과제 <span className="muted small">(수업 과제로 만든 작품이면 선택)</span>
            <select
              value={form.assignmentId ?? ""}
              onChange={(e) => set("assignmentId", e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">과제와 관계없음 (자유 작품)</option>
              {work?.assignment && !assignments.some((a) => a.id === work.assignment!.id) && (
                <option value={work.assignment.id}>{work.assignment.title} (마감됨)</option>
              )}
              {assignments.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title}
                  {a.dueDate ? ` — 마감 ${a.dueDate.replace(/-/g, ".")}` : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="field">
          <span>사용한 AI 도구 *</span>
          <TagInput value={form.aiTools} onChange={(v) => set("aiTools", v)} suggestions={AI_SUGGESTIONS} placeholder="입력 후 Enter" />
        </div>
        <label>
          AI 활용 과정 *
          <textarea
            rows={6}
            value={form.aiProcess}
            onChange={(e) => set("aiProcess", e.target.value)}
            placeholder="AI에게 맡긴 부분, 내가 직접 고치거나 만든 부분, 기억에 남는 프롬프트 등을 적어 주세요."
          />
        </label>
        <div className="field">
          <span>사용 기술 *</span>
          <TagInput value={form.techTags} onChange={(v) => set("techTags", v)} suggestions={TECH_SUGGESTIONS} placeholder="입력 후 Enter" />
        </div>
        <label>
          실행 링크 <span className="muted small">(GitHub Pages, Vercel, Replit 등 — 누구나 볼 수 있음)</span>
          <input type="url" value={form.demoUrl} onChange={(e) => set("demoUrl", e.target.value)} placeholder="https://" />
        </label>
        <label>
          유튜브 영상 링크 <span className="muted small">(누구나 볼 수 있음)</span>
          <input type="url" value={form.youtubeUrl} onChange={(e) => set("youtubeUrl", e.target.value)} placeholder="https://youtu.be/…" />
        </label>
        <div className="field">
          <span>
            공동 제작자 <span className="muted small">(팀 프로젝트일 때 친구의 학생코드 입력, 예: 2026-03 · 최대 5명)</span>
          </span>
          <CoauthorInput value={form.coauthors} onChange={(v) => set("coauthors", v)} />
          {status === "approved" && <span className="muted small">공동 제작자를 바꾸면 다시 승인을 받아야 합니다.</span>}
        </div>
        <label>
          GitHub 저장소 링크 <span className="muted small">(본인과 선생님만 볼 수 있음)</span>
          <input type="url" value={form.githubUrl} onChange={(e) => set("githubUrl", e.target.value)} placeholder="https://github.com/…" />
        </label>

        {error && <p className="error prewrap">{error}</p>}
        {message && <p className="success">{message}</p>}

        <div className="row">
          <button className="btn" disabled={busy}>
            {id ? "저장" : "저장하고 파일 올리기"}
          </button>
          {id && editableForSubmit && (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>
              저장하고 승인 요청
            </button>
          )}
          {id && status === "pending" && !work?.approvedAt && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => action(() => api.post(`/api/me/works/${id}/withdraw`))}
            >
              승인 요청 취소
            </button>
          )}
          {id && <Link to={`/works/${id}`}>미리보기</Link>}
        </div>
      </form>

      {id && work && (
        <section className="panel">
          <h2>첨부 파일 <span className="muted small">(파일당 20MB 이하)</span></h2>
          {FILE_SLOTS.map((slot) => (
            <FileSlot
              key={slot.kind}
              {...slot}
              files={work.files.filter((f) => f.kind === slot.kind)}
              disabled={busy}
              onUpload={(file) =>
                action(async () => {
                  const fd = new FormData();
                  fd.append("kind", slot.kind);
                  fd.append("file", file);
                  const r = await api.post<{ resubmitted: boolean }>(`/api/me/works/${id}/files`, fd);
                  notifyResubmit(r);
                })
              }
              onDelete={(f) =>
                confirm("이 파일을 삭제할까요?") &&
                action(async () => notifyResubmit(await api.del<{ resubmitted: boolean }>(`/api/me/works/${id}/files/${f.id}`)))
              }
            />
          ))}
        </section>
      )}

      {id && work && status !== "approved" && (
        <div className="right">
          <button
            className="btn btn-danger btn-sm"
            disabled={busy}
            onClick={() =>
              confirm("작품을 삭제할까요? 되돌릴 수 없습니다.") &&
              action(() => api.del(`/api/me/works/${id}`), () => navigate("/me/works"))
            }
          >
            작품 삭제
          </button>
        </div>
      )}
    </div>
  );
}

function CoauthorInput({
  value,
  onChange,
}: {
  value: { code: string; name: string }[];
  onChange: (v: { code: string; name: string }[]) => void;
}) {
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function add() {
    const c = code.trim();
    if (!c) return;
    if (!/^\d{4}-\d{1,3}$/.test(c)) return setErr("학생코드는 2026-03 처럼 입력하세요.");
    if (value.length >= 5) return setErr("공동 제작자는 5명까지 넣을 수 있습니다.");
    setBusy(true);
    setErr("");
    try {
      const r = await api.get<{ code: string; name: string }>(`/api/me/lookup/${encodeURIComponent(c)}`);
      if (!value.some((v) => v.code === r.code)) onChange([...value, r]);
      setCode("");
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <div className="tags">
        {value.map((v) => (
          <span key={v.code} className="tag tag-removable">
            {v.name}
            <button type="button" aria-label={`${v.code} 삭제`} onClick={() => onChange(value.filter((x) => x.code !== v.code))}>
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="row">
        <input
          style={{ maxWidth: 160 }}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              add();
            }
          }}
          placeholder="2026-03"
        />
        <button type="button" className="btn btn-sm" disabled={busy} onClick={add}>
          확인 후 추가
        </button>
      </div>
      {err && <p className="error small">{err}</p>}
    </div>
  );
}

function FileSlot(props: {
  kind: FileKind;
  label: string;
  accept: string;
  help: string;
  multiple?: boolean;
  files: WorkFile[];
  disabled: boolean;
  onUpload: (f: File) => void;
  onDelete: (f: WorkFile) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [localError, setLocalError] = useState("");
  const isImage = props.kind === "cover" || props.kind === "screenshot";
  return (
    <div className="file-slot">
      <div className="file-slot-head">
        <div>
          <strong>{props.label}</strong> <span className="muted small">{props.help}</span>
        </div>
        <button type="button" className="btn btn-sm" disabled={props.disabled} onClick={() => input.current?.click()}>
          {props.files.length && !props.multiple ? "교체" : "파일 선택"}
        </button>
        <input
          ref={input}
          type="file"
          hidden
          accept={props.accept}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            setLocalError("");
            if (!f) return;
            if (f.size > MAX) return setLocalError(`20MB를 넘는 파일입니다 (${formatSize(f.size)}).`);
            props.onUpload(f);
          }}
        />
      </div>
      {localError && <p className="error small">{localError}</p>}
      <div className="file-items">
        {props.files.map((f) => (
          <div key={f.id} className="file-item">
            {isImage && <img src={fileUrl(f.id)} alt="" />}
            <span className="small">
              {f.originalName} ({formatSize(f.size)})
            </span>
            <button type="button" className="link-btn small" disabled={props.disabled} onClick={() => props.onDelete(f)}>
              삭제
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
