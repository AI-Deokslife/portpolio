import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage, formatSize } from "../api";
import { useAuth } from "../auth";

interface BackupInfo {
  works: number;
  files: number;
  bytes: number;
  maxBytes: number;
}

/** 백업·내보내기: 작품 목록 엑셀, 기수별 원본 zip, 전체 백업 */
export default function ExportPage() {
  const { me, schoolYear } = useAuth();
  const isAdmin = me?.role === "admin";
  const [cohorts, setCohorts] = useState<{ cohort: number; count: number }[]>([]);
  const [csvYear, setCsvYear] = useState("");
  const [includeAll, setIncludeAll] = useState(false);
  const [info, setInfo] = useState<BackupInfo | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .get<{ cohorts: { cohort: number; count: number }[] }>("/api/cohorts")
      .then((r) => setCohorts(r.cohorts))
      .catch((e) => setError(errorMessage(e)));
    if (isAdmin) api.get<BackupInfo>("/api/admin/backup/info").then(setInfo).catch(() => {});
  }, [isAdmin]);

  const years = Array.from({ length: 6 }, (_, i) => (schoolYear ?? new Date().getFullYear()) - i);
  const tooBig = info ? info.bytes > info.maxBytes : false;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>백업 · 내보내기</h1>
          <p className="muted small">내려받은 파일에는 학생 실명이 들어 있습니다. 학교 밖으로 공유하지 마세요.</p>
        </div>
      </div>
      {error && <p className="error">{error}</p>}

      {isAdmin && (
        <section className="panel">
          <h2>전체 백업 <span className="muted small">(최고 관리자)</span></h2>
          <p className="small">
            모든 데이터(학생·작품·승인 기록·과제·컬렉션)와 첨부 파일 원본을 zip 하나로 받습니다.{" "}
            <strong>학기마다 한 번씩</strong> 받아서 학교 드라이브 등에 보관하세요.
          </p>
          {info && (
            <p className="muted small">
              현재 작품 {info.works}개 · 첨부 파일 {info.files}개 · 약 {formatSize(info.bytes)}
            </p>
          )}
          <div className="row">
            {tooBig ? (
              <span className="error small">파일이 3.5GB를 넘어 한 번에 받을 수 없습니다. DB만 받고, 파일은 아래 기수별로 받아 주세요.</span>
            ) : (
              <a className="btn btn-primary" href="/api/admin/backup">
                전체 백업 받기 (DB + 파일)
              </a>
            )}
            <a className="btn" href="/api/admin/backup?files=0">
              DB만 받기 (빠름)
            </a>
          </div>
          <p className="muted small">
            보안상 비밀번호는 백업에 들어가지 않습니다. 데이터베이스는 Cloudflare가 최근 30일 안의 시점으로도 되돌릴 수 있습니다(D1 Time
            Travel).
          </p>
        </section>
      )}

      <section className="panel">
        <h2>작품 목록 (엑셀)</h2>
        <p className="small">작품별 제목, 제작 학생(실명), 학년도, 상태, 과제, AI 도구, 링크를 CSV로 받습니다. 엑셀에서 바로 열립니다.</p>
        <div className="row">
          <select value={csvYear} onChange={(e) => setCsvYear(e.target.value)} style={{ width: "auto" }} aria-label="학년도">
            <option value="">전체 학년도</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}학년도
              </option>
            ))}
          </select>
          <a className="btn" href={`/api/admin/export/works.csv${csvYear ? `?year=${csvYear}` : ""}`}>
            CSV 받기
          </a>
        </div>
      </section>

      <section className="panel">
        <h2>기수별 원본 일괄 받기</h2>
        <p className="small">
          한 기수의 작품을 학생별 폴더로 묶어 받습니다. 작품마다 <code>작품정보.txt</code>와 첨부 파일 원본이 들어 있습니다. 졸업 전에
          받아 두면 좋습니다. 학생 한 명만 받으려면 <Link to="/admin/students">학생 관리</Link>의 "작품 받기"를 누르세요.
        </p>
        <label className="check">
          <input type="checkbox" checked={includeAll} onChange={(e) => setIncludeAll(e.target.checked)} />
          <span>공개되지 않은 작품(작성 중·승인 대기·반려)도 포함</span>
        </label>
        {cohorts.length === 0 ? (
          <p className="muted small">아직 공개된 작품이 있는 기수가 없습니다.</p>
        ) : (
          <div className="row">
            {cohorts.map((c) => (
              <a key={c.cohort} className="btn" href={`/api/admin/export/cohorts/${c.cohort}${includeAll ? "?all=1" : ""}`}>
                {c.cohort}학번 <span className="muted small">공개 {c.count}개</span>
              </a>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
