import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../api";

/** 처음 배포했을 때 최고 관리자 계정을 만드는 화면 */
export default function SetupPage() {
  const [status, setStatus] = useState<{ needed: boolean; tokenConfigured: boolean } | null>(null);
  const [form, setForm] = useState({ token: "", login_id: "", name: "", password: "" });
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    api.get<{ needed: boolean; tokenConfigured: boolean }>("/api/auth/setup").then(setStatus).catch((e) => setError(errorMessage(e)));
  }, []);

  if (!status) return <p className="center muted">{error || "확인 중…"}</p>;
  if (done || !status.needed)
    return (
      <div className="panel narrow">
        <h1>초기 설정 완료</h1>
        <p>최고 관리자 계정이 있습니다.</p>
        <Link to="/login" className="btn btn-primary">
          로그인하기
        </Link>
      </div>
    );

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <form
      className="panel narrow"
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        try {
          await api.post("/api/auth/setup", form);
          setDone(true);
        } catch (err) {
          setError(errorMessage(err));
        }
      }}
    >
      <h1>초기 설정: 최고 관리자 만들기</h1>
      {!status.tokenConfigured && (
        <p className="notice notice-error">
          서버에 SETUP_TOKEN이 없습니다. <code>npx wrangler secret put SETUP_TOKEN</code> 으로 먼저 설정하세요.
        </p>
      )}
      <label>
        설정 토큰 (SETUP_TOKEN)
        <input type="password" value={form.token} onChange={set("token")} required />
      </label>
      <label>
        관리자 아이디
        <input value={form.login_id} onChange={set("login_id")} required />
      </label>
      <label>
        이름
        <input value={form.name} onChange={set("name")} required />
      </label>
      <label>
        비밀번호 <span className="muted small">(8자 이상, 영문+숫자)</span>
        <input type="password" value={form.password} onChange={set("password")} required />
      </label>
      {error && <p className="error">{error}</p>}
      <button className="btn btn-primary">만들기</button>
    </form>
  );
}
