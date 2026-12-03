import { useEffect, useState } from "react";
import { api, errorMessage } from "../api";
import { useAuth } from "../auth";

interface ClassInfo {
  id: number;
  grade: number;
  classNo: number;
  label: string;
  teacherIds: number[];
  members: { id: number; name: string; code: string }[];
}

interface Data {
  schoolYear: number;
  year: number;
  years: number[];
  programYears: number;
  teachers: { id: number; name: string }[];
  unassigned: { id: number; name: string; code: string; grade: number }[];
  classes: ClassInfo[];
}

export default function ClassesPage() {
  const { me, refresh } = useAuth();
  const [year, setYear] = useState<number | null>(null);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const isAdmin = me?.role === "admin";

  const load = () =>
    api
      .get<Data>(`/api/admin/classes${year ? `?year=${year}` : ""}`)
      .then((d) => {
        setData(d);
        setSelected(new Set());
      })
      .catch((e) => setError(errorMessage(e)));

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year]);

  async function run(fn: () => Promise<unknown>) {
    try {
      await fn();
      await load();
      await refresh(); // 메뉴의 "여러 반" 상태 갱신
    } catch (e) {
      alert(errorMessage(e));
    }
  }

  if (!data) return <p className="center muted">{error || "불러오는 중…"}</p>;
  const editable = data.year === data.schoolYear;
  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>반 관리</h1>
          <p className="muted small">
            반은 학년도마다 따로 관리됩니다. 학년에 반이 하나면 재학생이 자동으로 배정되고, 반을 추가하면 직접 나눌 수 있습니다.
          </p>
        </div>
        <select value={data.year} onChange={(e) => setYear(Number(e.target.value))} aria-label="학년도">
          {data.years.map((y) => (
            <option key={y} value={y}>
              {y}학년도{y === data.schoolYear ? " (현재)" : ""}
            </option>
          ))}
        </select>
      </div>
      {!editable && <div className="notice small">지난 학년도 기록입니다. 보기만 가능합니다.</div>}

      {Array.from({ length: data.programYears }, (_, i) => i + 1).map((grade) => {
        const classes = data.classes.filter((c) => c.grade === grade);
        const waiting = data.unassigned.filter((u) => u.grade === grade);
        return (
          <section key={grade} className="panel">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2>{grade}학년</h2>
              {isAdmin && editable && (
                <button className="btn btn-sm" onClick={() => run(() => api.post("/api/admin/classes", { grade, year: data.year }))}>
                  + 반 추가
                </button>
              )}
            </div>

            {waiting.length > 0 && editable && (
              <div className="notice notice-warn">
                <strong>반이 정해지지 않은 학생 {waiting.length}명</strong> — 선택한 뒤 아래 반의 "선택한 학생 배정"을 누르세요.
                <div className="student-chips">
                  {waiting.map((u) => (
                    <label key={u.id} className={`student-chip ${selected.has(u.id) ? "on" : ""}`}>
                      <input type="checkbox" checked={selected.has(u.id)} onChange={() => toggle(u.id)} /> {u.name}{" "}
                      <span className="muted small">{u.code}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="class-grid">
              {classes.map((cl) => (
                <div key={cl.id} className="class-card">
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <strong>{cl.label}</strong>
                    <span className="muted small">{cl.members.length}명</span>
                  </div>
                  <div className="small">
                    담당:{" "}
                    {editable ? (
                      <TeacherPicker
                        teachers={data.teachers}
                        value={cl.teacherIds}
                        onChange={(ids) => run(() => api.put(`/api/admin/classes/${cl.id}/teachers`, { teacherIds: ids }))}
                      />
                    ) : (
                      data.teachers
                        .filter((t) => cl.teacherIds.includes(t.id))
                        .map((t) => t.name)
                        .join(", ") || "-"
                    )}
                  </div>
                  <div className="student-chips">
                    {cl.members.map((m) => (
                      <label key={m.id} className={`student-chip ${selected.has(m.id) ? "on" : ""}`}>
                        {editable && classes.length > 1 && (
                          <input type="checkbox" checked={selected.has(m.id)} onChange={() => toggle(m.id)} />
                        )}{" "}
                        {m.name} <span className="muted small">{m.code}</span>
                      </label>
                    ))}
                  </div>
                  {editable && (
                    <div className="row">
                      {selected.size > 0 && (
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => run(() => api.post(`/api/admin/classes/${cl.id}/members`, { studentIds: [...selected] }))}
                        >
                          선택한 학생 {selected.size}명 이 반으로
                        </button>
                      )}
                      {isAdmin && classes.length > 1 && cl.members.length === 0 && (
                        <button
                          className="link-btn small"
                          onClick={() => confirm(`${cl.label}을 삭제할까요?`) && run(() => api.del(`/api/admin/classes/${cl.id}`))}
                        >
                          반 삭제
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function TeacherPicker({
  teachers,
  value,
  onChange,
}: {
  teachers: { id: number; name: string }[];
  value: number[];
  onChange: (ids: number[]) => void;
}) {
  return (
    <span className="teacher-picker">
      {teachers.map((t) => {
        const on = value.includes(t.id);
        return (
          <button
            key={t.id}
            type="button"
            className={`chip ${on ? "chip-on" : ""}`}
            onClick={() => onChange(on ? value.filter((v) => v !== t.id) : [...value, t.id])}
          >
            {on ? "✓ " : ""}
            {t.name}
          </button>
        );
      })}
    </span>
  );
}
