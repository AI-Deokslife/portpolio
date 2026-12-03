import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage, STATUS_LABEL, type StudentStatus } from "../api";
import { useAuth } from "../auth";
import { TempPasswordNotice } from "../components";

interface Student {
  id: number;
  loginId: string;
  name: string;
  code: string;
  studentNo: number;
  admissionYear: number;
  baseAdmissionYear: number;
  statusOverride: "auto" | StudentStatus;
  status: StudentStatus;
  grade: number;
  isActive: boolean;
  mustChangePassword: boolean;
  approvedCount: number;
  pendingCount: number;
  classId: number | null;
  classLabel: string | null;
}

type Temp = { label: string; password: string }[];

export default function StudentsPage() {
  const { multiClass } = useAuth();
  const [classFilter, setClassFilter] = useState("");
  const [data, setData] = useState<{ schoolYear: number; cohorts: number[]; students: Student[] } | null>(null);
  const [cohort, setCohort] = useState("");
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"list" | "bulk" | "single">("list");
  const [temp, setTemp] = useState<Temp | null>(null);
  const [editing, setEditing] = useState<Student | null>(null);
  const [error, setError] = useState("");

  const load = () =>
    api
      .get<{ schoolYear: number; cohorts: number[]; students: Student[] }>(`/api/admin/students${cohort ? `?cohort=${cohort}` : ""}`)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cohort]);

  const classOptions = [...new Map((data?.students ?? []).filter((s) => s.classId).map((s) => [s.classId!, s.classLabel!])).entries()].sort(
    (a, b) => a[1].localeCompare(b[1], "ko"),
  );
  const students = (data?.students ?? []).filter(
    (s) =>
      (!q || s.name.includes(q) || s.loginId.includes(q) || s.code.includes(q)) &&
      (!classFilter || String(s.classId) === classFilter),
  );

  async function resetPassword(s: Student) {
    if (!confirm(`${s.name}(${s.loginId}) 학생의 비밀번호를 초기화할까요?`)) return;
    try {
      const r = await api.post<{ tempPassword: string }>(`/api/admin/users/${s.id}/reset-password`);
      setTemp([{ label: `${s.name} (${s.loginId})`, password: r.tempPassword }]);
      load();
    } catch (e) {
      alert(errorMessage(e));
    }
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>학생 관리</h1>
          <p className="muted small">현재 {data?.schoolYear}학년도 · 학년은 입학년도로 자동 계산됩니다.</p>
        </div>
        <div className="tabs">
          <button className={tab === "list" ? "active" : ""} onClick={() => setTab("list")}>
            목록
          </button>
          <button className={tab === "bulk" ? "active" : ""} onClick={() => setTab("bulk")}>
            일괄 등록
          </button>
          <button className={tab === "single" ? "active" : ""} onClick={() => setTab("single")}>
            한 명 등록
          </button>
        </div>
      </div>

      {temp && <TempPasswordNotice rows={temp} onClose={() => setTemp(null)} />}
      {error && <p className="error">{error}</p>}

      {tab === "bulk" && (
        <BulkForm
          onCreated={(rows) => {
            setTemp(rows);
            setTab("list");
            load();
          }}
        />
      )}
      {tab === "single" && (
        <SingleForm
          onCreated={(rows) => {
            setTemp(rows);
            setTab("list");
            load();
          }}
        />
      )}

      {tab === "list" && (
        <>
          <div className="filters">
            <select value={cohort} onChange={(e) => setCohort(e.target.value)} aria-label="기수">
              <option value="">전체 기수</option>
              {data?.cohorts.map((c) => (
                <option key={c} value={c}>
                  {c}학번
                </option>
              ))}
            </select>
            {multiClass && (
              <select value={classFilter} onChange={(e) => setClassFilter(e.target.value)} aria-label="반">
                <option value="">전체 반</option>
                {classOptions.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            )}
            <input type="search" placeholder="이름, 아이디, 학생코드 검색" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>학생코드</th>
                  <th>이름</th>
                  <th>아이디</th>
                  <th>상태</th>
                  {multiClass && <th>반</th>}
                  <th>공개/대기</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => (
                  <tr key={s.id} className={s.isActive ? "" : "inactive"}>
                    <td>
                      <Link to={`/s/${s.code}`}>{s.code}</Link>
                    </td>
                    <td>{s.name}</td>
                    <td>
                      {s.loginId}
                      {s.mustChangePassword && <span className="tag tag-warn small">임시 비번</span>}
                    </td>
                    <td>
                      {STATUS_LABEL[s.status]}
                      {s.status === "enrolled" && ` ${s.grade}학년`}
                      {s.statusOverride !== "auto" && <span className="muted small"> (수동)</span>}
                      {s.baseAdmissionYear !== s.admissionYear && <span className="muted small"> (기준 {s.baseAdmissionYear})</span>}
                      {!s.isActive && <span className="tag small">중지</span>}
                    </td>
                    {multiClass && <td>{s.classLabel ?? "-"}</td>}
                    <td>
                      {s.approvedCount} / {s.pendingCount}
                    </td>
                    <td className="nowrap">
                      <button className="link-btn small" onClick={() => setEditing(s)}>
                        수정
                      </button>{" "}
                      <button className="link-btn small" onClick={() => resetPassword(s)}>
                        비번 초기화
                      </button>{" "}
                      <Link className="small" to={`/admin/students/${s.id}/works/new`}>
                        작품 등록
                      </Link>
                      {s.approvedCount > 0 && (
                        <>
                          {" "}
                          <a className="small" href={`/api/admin/export/students/${s.id}`}>
                            작품 받기
                          </a>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
                {students.length === 0 && (
                  <tr>
                    <td colSpan={multiClass ? 7 : 6} className="center muted">
                      학생이 없습니다. "일괄 등록"으로 추가하세요.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {editing && (
        <EditStudent
          s={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function BulkForm({ onCreated }: { onCreated: (rows: Temp) => void }) {
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<{ loginId: string; name: string; code: string }[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function run(dryRun: boolean) {
    setBusy(true);
    setErrors([]);
    try {
      const r = await api.post<{
        errors: string[];
        preview?: { loginId: string; name: string; code: string }[];
        created?: { loginId: string; name: string; tempPassword: string }[];
      }>("/api/admin/students/bulk", { text, dryRun });
      if (r.errors.length) {
        setErrors(r.errors);
        setPreview(null);
      } else if (dryRun) setPreview(r.preview ?? []);
      else onCreated((r.created ?? []).map((c) => ({ label: `${c.name} (${c.loginId})`, password: c.tempPassword })));
    } catch (e) {
      setErrors([errorMessage(e)]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <h2>학생 일괄 등록</h2>
      <p className="small">
        엑셀에서 <strong>로그인ID, 이름, 입학년도, 번호</strong> 4개 열(필요하면 5번째 열에 임시 비밀번호)을 복사해 아래에 붙여넣으세요.
        CSV도 됩니다. 임시 비밀번호를 비우면 자동으로 만들어집니다.
      </p>
      <pre className="example">{"로그인ID\t이름\t입학년도\t번호\ns2026001\t김민수\t2026\t1\ns2026002\t이서연\t2026\t2"}</pre>
      <textarea
        rows={10}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setPreview(null);
        }}
        placeholder="여기에 붙여넣기"
      />
      {errors.length > 0 && (
        <ul className="error small">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      {preview && (
        <div>
          <p className="success">{preview.length}명을 등록합니다. 확인 후 "등록"을 누르세요.</p>
          <div className="table-wrap">
            <table className="table compact">
              <tbody>
                {preview.map((p) => (
                  <tr key={p.loginId}>
                    <td>{p.code}</td>
                    <td>{p.name}</td>
                    <td>{p.loginId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <div className="row">
        <button className="btn" disabled={busy || !text.trim()} onClick={() => run(true)}>
          미리보기
        </button>
        <button className="btn btn-primary" disabled={busy || !preview} onClick={() => run(false)}>
          등록
        </button>
      </div>
    </div>
  );
}

function SingleForm({ onCreated }: { onCreated: (rows: Temp) => void }) {
  const year = new Date().getFullYear();
  const [f, setF] = useState({ loginId: "", name: "", admissionYear: String(year), studentNo: "" });
  const [error, setError] = useState("");
  return (
    <form
      className="panel narrow"
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        try {
          const r = await api.post<{ created: { loginId: string; name: string; tempPassword: string }[] }>("/api/admin/students", {
            ...f,
            admissionYear: Number(f.admissionYear),
            studentNo: Number(f.studentNo),
          });
          onCreated(r.created.map((c) => ({ label: `${c.name} (${c.loginId})`, password: c.tempPassword })));
        } catch (err) {
          setError(errorMessage(err));
        }
      }}
    >
      <h2>학생 한 명 등록</h2>
      <label>
        로그인ID
        <input value={f.loginId} onChange={(e) => setF({ ...f, loginId: e.target.value })} required />
      </label>
      <label>
        이름
        <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
      </label>
      <label>
        입학년도
        <input type="number" value={f.admissionYear} onChange={(e) => setF({ ...f, admissionYear: e.target.value })} required />
      </label>
      <label>
        기수 내 번호
        <input type="number" min={1} value={f.studentNo} onChange={(e) => setF({ ...f, studentNo: e.target.value })} required />
      </label>
      {error && <p className="error prewrap">{error}</p>}
      <button className="btn btn-primary">등록</button>
    </form>
  );
}

function EditStudent({ s, onClose, onSaved }: { s: Student; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(s.name);
  const [base, setBase] = useState(String(s.baseAdmissionYear));
  const [override, setOverride] = useState(s.statusOverride);
  const [active, setActive] = useState(s.isActive);
  const [error, setError] = useState("");

  return (
    <div className="modal-back" onClick={onClose}>
      <form
        className="panel modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api.patch(`/api/admin/students/${s.id}`, {
              name,
              baseAdmissionYear: Number(base),
              statusOverride: override,
              isActive: active,
            });
            onSaved();
          } catch (err) {
            setError(errorMessage(err));
          }
        }}
      >
        <h2>
          {s.name} <span className="muted small">{s.code}</span>
        </h2>
        <label>
          이름
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          기준 입학년도 <span className="muted small">(실제 {s.admissionYear}학번 · 유급·휴학 시 1년 늦추면 학년이 맞춰집니다)</span>
          <input type="number" value={base} onChange={(e) => setBase(e.target.value)} />
        </label>
        <label>
          상태
          <select value={override} onChange={(e) => setOverride(e.target.value as Student["statusOverride"])}>
            <option value="auto">자동 (입학년도로 계산)</option>
            <option value="enrolled">재학 (고정)</option>
            <option value="on_leave">휴학</option>
            <option value="graduated">졸업 (조기 졸업 등)</option>
            <option value="withdrawn">자퇴</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          <span>로그인 허용 (끄면 계정 사용 중지, 작품은 그대로 보관)</span>
        </label>
        {error && <p className="error">{error}</p>}
        <div className="row">
          <button className="btn btn-primary">저장</button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            취소
          </button>
        </div>
      </form>
    </div>
  );
}
