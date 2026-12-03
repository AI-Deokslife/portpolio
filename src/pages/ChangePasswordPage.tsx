import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { api, errorMessage } from "../api";
import { useAuth } from "../auth";

export default function ChangePasswordPage() {
  const { me, loading, refresh } = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (loading) return null;
  if (!me) return <Navigate to="/login" replace />;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (next !== confirmPw) return setError("새 비밀번호가 서로 다릅니다.");
    setBusy(true);
    setError("");
    try {
      await api.post("/api/auth/change-password", { current, next });
      await refresh();
      alert("비밀번호를 변경했습니다.");
      navigate(me!.role === "student" ? "/me/works" : me!.role === "admin" || me!.role === "teacher" ? "/admin/reviews" : "/");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel narrow" onSubmit={submit}>
      <h1>비밀번호 변경</h1>
      {me.mustChangePassword && (
        <p className="notice notice-warn">처음 로그인했거나 비밀번호가 초기화되었습니다. 새 비밀번호를 정해 주세요.</p>
      )}
      <label>
        현재(임시) 비밀번호
        <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
      </label>
      <label>
        새 비밀번호 <span className="muted small">(8자 이상, 영문+숫자)</span>
        <input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required />
      </label>
      <label>
        새 비밀번호 확인
        <input type="password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} autoComplete="new-password" required />
      </label>
      {error && <p className="error">{error}</p>}
      <button className="btn btn-primary" disabled={busy}>
        변경
      </button>
    </form>
  );
}
