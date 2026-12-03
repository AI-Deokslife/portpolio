import { useEffect, useState } from "react";
import { api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { TempPasswordNotice } from "../components";

interface Teacher {
  id: number;
  loginId: string;
  name: string;
  role: "admin" | "teacher";
  isActive: boolean;
  mustChangePassword: boolean;
}

export default function TeachersPage() {
  const { me } = useAuth();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [temp, setTemp] = useState<{ label: string; password: string }[] | null>(null);
  const [form, setForm] = useState({ loginId: "", name: "", role: "teacher" });
  const [error, setError] = useState("");
  const [settings, setSettings] = useState<{ programYears: number; startMonth: number } | null>(null);

  const load = () =>
    api
      .get<{ teachers: Teacher[] }>("/api/admin/teachers")
      .then((r) => setTeachers(r.teachers))
      .catch((e) => setError(errorMessage(e)));

  useEffect(() => {
    load();
    api.get<{ settings: { programYears: number; startMonth: number } }>("/api/admin/settings").then((r) => setSettings(r.settings));
  }, []);

  async function update(t: Teacher, patch: Partial<Teacher>, msg: string) {
    if (!confirm(msg)) return;
    try {
      await api.patch(`/api/admin/teachers/${t.id}`, patch);
      load();
    } catch (e) {
      alert(errorMessage(e));
    }
  }

  async function reset(t: Teacher) {
    if (!confirm(`${t.name} 선생님의 비밀번호를 초기화할까요?`)) return;
    try {
      const r = await api.post<{ tempPassword: string }>(`/api/admin/users/${t.id}/reset-password`);
      setTemp([{ label: `${t.name} (${t.loginId})`, password: r.tempPassword }]);
      load();
    } catch (e) {
      alert(errorMessage(e));
    }
  }

  const admins = teachers.filter((t) => t.role === "admin" && t.isActive).length;

  return (
    <div>
      <h1>교사 관리</h1>
      {admins < 2 && (
        <div className="notice notice-warn small">
          최고 관리자가 {admins}명입니다. 선생님 전근 등에 대비해 <strong>최고 관리자를 2명 이상</strong> 두는 것을 권장합니다.
        </div>
      )}
      {temp && <TempPasswordNotice rows={temp} onClose={() => setTemp(null)} />}
      {error && <p className="error">{error}</p>}

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>이름</th>
              <th>아이디</th>
              <th>권한</th>
              <th>상태</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {teachers.map((t) => (
              <tr key={t.id} className={t.isActive ? "" : "inactive"}>
                <td>{t.name}</td>
                <td>
                  {t.loginId}
                  {t.mustChangePassword && <span className="tag tag-warn small">임시 비번</span>}
                </td>
                <td>{t.role === "admin" ? "최고 관리자" : "교사"}</td>
                <td>{t.isActive ? "사용 중" : "중지"}</td>
                <td className="nowrap">
                  {t.id !== me?.id && (
                    <>
                      <button
                        className="link-btn small"
                        onClick={() =>
                          update(
                            t,
                            { role: t.role === "admin" ? "teacher" : "admin" },
                            t.role === "admin" ? "최고 관리자 권한을 해제할까요?" : "최고 관리자로 지정할까요?",
                          )
                        }
                      >
                        {t.role === "admin" ? "관리자 해제" : "관리자 지정"}
                      </button>{" "}
                      <button
                        className="link-btn small"
                        onClick={() =>
                          update(t, { isActive: !t.isActive }, t.isActive ? "계정 사용을 중지할까요? (전근 등)" : "계정을 다시 사용하게 할까요?")
                        }
                      >
                        {t.isActive ? "사용 중지" : "다시 사용"}
                      </button>{" "}
                      <button className="link-btn small" onClick={() => reset(t)}>
                        비번 초기화
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <form
        className="panel narrow"
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          try {
            const r = await api.post<{ loginId: string; name: string; tempPassword: string }>("/api/admin/teachers", form);
            setTemp([{ label: `${r.name} (${r.loginId})`, password: r.tempPassword }]);
            setForm({ loginId: "", name: "", role: "teacher" });
            load();
          } catch (err) {
            setError(errorMessage(err));
          }
        }}
      >
        <h2>교사 계정 만들기</h2>
        <label>
          로그인ID
          <input value={form.loginId} onChange={(e) => setForm({ ...form, loginId: e.target.value })} required />
        </label>
        <label>
          이름
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        </label>
        <label>
          권한
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            <option value="teacher">교사 (승인·학생 관리)</option>
            <option value="admin">최고 관리자 (교사 관리·설정 포함)</option>
          </select>
        </label>
        <button className="btn btn-primary">만들기</button>
      </form>

      {settings && (
        <form
          className="panel narrow"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.put("/api/admin/settings", settings);
              alert("저장했습니다.");
            } catch (err) {
              alert(errorMessage(err));
            }
          }}
        >
          <h2>학사 설정</h2>
          <label>
            수업 연한 (년)
            <input
              type="number"
              min={1}
              max={6}
              value={settings.programYears}
              onChange={(e) => setSettings({ ...settings, programYears: Number(e.target.value) })}
            />
          </label>
          <label>
            학년도 시작 월
            <input
              type="number"
              min={1}
              max={12}
              value={settings.startMonth}
              onChange={(e) => setSettings({ ...settings, startMonth: Number(e.target.value) })}
            />
          </label>
          <button className="btn">저장</button>
        </form>
      )}
    </div>
  );
}
