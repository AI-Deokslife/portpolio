import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage, formatDate, WORK_STATUS_LABEL, type Assignment, type WorkStatus } from "../api";
import { StatusBadge } from "../components";

interface ListData {
  schoolYear: number;
  year: number;
  years: number[];
  programYears: number;
  assignments: Assignment[];
}

interface Detail {
  assignment: Assignment;
  works: { id: number; title: string; status: WorkStatus; submittedAt: string | null; approvedAt: string | null; authors: string }[];
  missing: { name: string; code: string }[];
}

interface FormState {
  title: string;
  description: string;
  grade: string;
  dueDate: string;
}
const EMPTY: FormState = { title: "", description: "", grade: "", dueDate: "" };

const gradeLabel = (g: number | null) => (g == null ? "전 학년" : `${g}학년`);

export default function AssignmentsPage() {
  const [year, setYear] = useState<number | null>(null);
  const [data, setData] = useState<ListData | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<FormState | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);

  const load = () =>
    api
      .get<ListData>(`/api/admin/assignments${year ? `?year=${year}` : ""}`)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year]);

  useEffect(() => {
    setDetail(null);
    if (openId == null) return;
    api
      .get<Detail>(`/api/admin/assignments/${openId}`)
      .then(setDetail)
      .catch((e) => setError(errorMessage(e)));
  }, [openId]);

  async function run(fn: () => Promise<unknown>) {
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const toBody = (f: FormState, isOpen = true) => ({
    title: f.title,
    description: f.description,
    grade: f.grade ? Number(f.grade) : null,
    dueDate: f.dueDate || null,
    isOpen,
  });

  if (!data) return <p className="center muted">{error || "불러오는 중…"}</p>;
  const current = data.year === data.schoolYear;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>과제</h1>
          <p className="muted small">학생이 작품을 등록할 때 과제를 고르면 여기서 제출 현황을 볼 수 있습니다. 과제는 학년도별로 관리됩니다.</p>
        </div>
        <div className="row">
          <select value={data.year} onChange={(e) => setYear(Number(e.target.value))} aria-label="학년도">
            {data.years.map((y) => (
              <option key={y} value={y}>
                {y}학년도
              </option>
            ))}
          </select>
          {current && (
            <button
              className="btn btn-primary"
              onClick={() => {
                setEditingId(null);
                setForm(form && editingId == null ? null : EMPTY);
              }}
            >
              + 새 과제
            </button>
          )}
        </div>
      </div>

      {form && (
        <form
          className="panel"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              if (editingId) {
                const a = data.assignments.find((x) => x.id === editingId);
                await api.put(`/api/admin/assignments/${editingId}`, toBody(form, a?.isOpen ?? true));
              } else {
                await api.post("/api/admin/assignments", toBody(form));
              }
              setForm(null);
              setEditingId(null);
            });
          }}
        >
          <h2>{editingId ? "과제 수정" : `${data.schoolYear}학년도 새 과제`}</h2>
          <div className="form-grid">
            <label>
              과제 이름 *
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={80} required placeholder="예: AI 챗봇 만들기" />
            </label>
            <label>
              대상 학년
              <select value={form.grade} onChange={(e) => setForm({ ...form, grade: e.target.value })}>
                <option value="">전 학년</option>
                {Array.from({ length: data.programYears }, (_, i) => i + 1).map((g) => (
                  <option key={g} value={g}>
                    {g}학년
                  </option>
                ))}
              </select>
            </label>
            <label>
              마감일 <span className="muted small">(안내용 — 지나도 자동으로 닫히지 않음)</span>
              <input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
            </label>
          </div>
          <label>
            과제 설명
            <textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={2000} />
          </label>
          <div className="row">
            <button className="btn btn-primary">{editingId ? "저장" : "만들기"}</button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setForm(null);
                setEditingId(null);
              }}
            >
              취소
            </button>
          </div>
        </form>
      )}

      {error && <p className="error">{error}</p>}
      {data.assignments.length === 0 && <p className="center muted">{data.year}학년도 과제가 없습니다.</p>}

      <div className="list">
        {data.assignments.map((a) => (
          <div key={a.id} className={`assignment ${a.isOpen ? "" : "closed"}`}>
            <div className="assignment-head">
              <div className="list-body">
                <div className="row">
                  <span className="tag">{gradeLabel(a.grade)}</span>
                  <strong>{a.title}</strong>
                  {a.isOpen ? <span className="badge badge-approved">제출 받는 중</span> : <span className="badge badge-draft">마감</span>}
                </div>
                <div className="muted small">
                  {a.dueDate && `마감 ${formatDate(a.dueDate)} · `}
                  작품 {a.counts.total}개 (공개 {a.counts.approved} · 승인 대기 {a.counts.pending})
                  {a.teacherName && ` · ${a.teacherName}`}
                </div>
              </div>
              <div className="row">
                <button className="btn btn-sm" onClick={() => setOpenId(openId === a.id ? null : a.id)}>
                  {openId === a.id ? "현황 닫기" : "제출 현황"}
                </button>
                {current && (
                  <>
                    <button
                      className="btn btn-sm"
                      onClick={() => run(() => api.put(`/api/admin/assignments/${a.id}`, { ...toBody({ title: a.title, description: a.description, grade: a.grade?.toString() ?? "", dueDate: a.dueDate ?? "" }), isOpen: !a.isOpen }))}
                    >
                      {a.isOpen ? "마감하기" : "다시 열기"}
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        setEditingId(a.id);
                        setForm({ title: a.title, description: a.description, grade: a.grade?.toString() ?? "", dueDate: a.dueDate ?? "" });
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                    >
                      수정
                    </button>
                  </>
                )}
                {a.counts.total === 0 && (
                  <button
                    className="btn btn-sm btn-danger"
                    onClick={() => confirm(`'${a.title}' 과제를 삭제할까요?`) && run(() => api.del(`/api/admin/assignments/${a.id}`))}
                  >
                    삭제
                  </button>
                )}
              </div>
            </div>
            {a.description && openId === a.id && <p className="small prewrap">{a.description}</p>}
            {openId === a.id && (
              <div className="assignment-detail">
                {!detail ? (
                  <p className="muted small">불러오는 중…</p>
                ) : (
                  <>
                    <h3>연결된 작품 {detail.works.length}개</h3>
                    {detail.works.length === 0 ? (
                      <p className="muted small">아직 없습니다.</p>
                    ) : (
                      <div className="table-wrap">
                        <table className="table compact">
                          <thead>
                            <tr>
                              <th>작품</th>
                              <th>제작자 (실명)</th>
                              <th>상태</th>
                              <th>제출일</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detail.works.map((w) => (
                              <tr key={w.id}>
                                <td>
                                  <Link to={`/works/${w.id}`}>{w.title}</Link>
                                </td>
                                <td>{w.authors}</td>
                                <td>
                                  <StatusBadge status={w.status} />
                                  <span className="sr-only">{WORK_STATUS_LABEL[w.status]}</span>
                                </td>
                                <td className="nowrap">{formatDate(w.submittedAt)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    <h3>
                      아직 작품이 없는 학생 {detail.missing.length}명{" "}
                      <span className="muted small">({gradeLabel(detail.assignment.grade)} 재학생 기준, 공동 제작 포함)</span>
                    </h3>
                    {detail.missing.length === 0 ? (
                      <p className="success small">모두 제출했습니다 🎉</p>
                    ) : (
                      <div className="student-chips">
                        {detail.missing.map((s) => (
                          <span key={s.code} className="student-chip">
                            {s.name} <span className="muted small">{s.code}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
