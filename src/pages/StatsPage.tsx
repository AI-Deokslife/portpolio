import { useEffect, useState } from "react";
import { api, errorMessage } from "../api";

interface Item {
  label: string;
  value: number;
}

interface Stats {
  schoolYear: number;
  year: number | "all";
  years: number[];
  totals: { works: number; draft: number; pending: number; approved: number; rejected: number; byTeacher: number };
  byGrade: Item[];
  byCohort: Item[];
  timeline: Item[];
  aiTools: Item[];
  techTags: Item[];
  participation: { year: number; enrolled: number; withWork: number; byGrade: { label: string; enrolled: number; withWork: number }[] };
  assignments: { id: number; title: string; grade: number | null; isOpen: boolean; approved: number; total: number; target: number }[];
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

/** 가로 막대: 한 가지 색(크기), 값은 막대 옆 글자로 표시 */
function Bars({ items, unit = "개", empty = "아직 데이터가 없습니다." }: { items: Item[]; unit?: string; empty?: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length || items.every((i) => i.value === 0)) return <p className="muted small">{empty}</p>;
  return (
    <div className="hbars" role="table">
      {items.map((i) => (
        <div key={i.label} className="hbar" role="row" title={`${i.label}: ${i.value}${unit}`}>
          <span className="hbar-label" role="cell">
            {i.label}
          </span>
          <span className="hbar-track" role="cell">
            {i.value > 0 && <span className="hbar-fill" style={{ width: `${(i.value / max) * 100}%` }} />}
          </span>
          <span className="hbar-value" role="cell">
            {i.value}
            {unit}
          </span>
        </div>
      ))}
    </div>
  );
}

/** 세로 막대(시간 흐름). 가장 큰 값과 0이 아닌 값만 숫자를 붙인다 */
function Columns({ items }: { items: Item[] }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (items.every((i) => i.value === 0)) return <p className="muted small">아직 공개된 작품이 없습니다.</p>;
  return (
    <div className="cols" role="table">
      {items.map((i) => (
        <div key={i.label} className="col" role="row" title={`${i.label}: ${i.value}개`}>
          <span className="col-value" role="cell">
            {i.value > 0 ? i.value : ""}
          </span>
          <span className="col-track">
            <span className="col-fill" style={{ height: `${(i.value / max) * 100}%` }} />
          </span>
          <span className="col-label" role="cell">
            {i.label}
          </span>
        </div>
      ))}
    </div>
  );
}

export default function StatsPage() {
  const [year, setYear] = useState<string>("");
  const [data, setData] = useState<Stats | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setError("");
    api
      .get<Stats>(`/api/admin/stats${year ? `?year=${year}` : ""}`)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, [year]);

  if (!data) return <p className="center muted">{error || "불러오는 중…"}</p>;
  const p = data.participation;
  const label = data.year === "all" ? "전체 기간" : `${data.year}학년도`;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>통계</h1>
          <p className="muted small">작품의 학년도(만든 해) 기준입니다. 공개된 작품만 셉니다(상태별 개수 제외).</p>
        </div>
        <select value={String(data.year)} onChange={(e) => setYear(e.target.value)} aria-label="기간">
          {data.years.map((y) => (
            <option key={y} value={y}>
              {y}학년도
            </option>
          ))}
          <option value="all">전체 기간</option>
        </select>
      </div>
      {error && <p className="error">{error}</p>}

      <div className="tiles">
        <div className="tile">
          <span className="tile-label">공개 작품</span>
          <span className="tile-num">{data.totals.approved}</span>
          <span className="tile-sub">{label}</span>
        </div>
        <div className="tile">
          <span className="tile-label">작품 참여율</span>
          <span className="tile-num">{pct(p.withWork, p.enrolled)}%</span>
          <span className="tile-sub">
            {p.year}학년도 재학생 {p.enrolled}명 중 {p.withWork}명
          </span>
        </div>
        <div className="tile">
          <span className="tile-label">승인 대기 · 반려</span>
          <span className="tile-num">
            {data.totals.pending} · {data.totals.rejected}
          </span>
          <span className="tile-sub">작성 중 {data.totals.draft}개</span>
        </div>
        <div className="tile">
          <span className="tile-label">교사 대신 등록</span>
          <span className="tile-num">{data.totals.byTeacher}</span>
          <span className="tile-sub">전체 {data.totals.works}개 중</span>
        </div>
      </div>

      <section className="panel">
        <h2>{data.year === "all" ? "학년도별 공개 작품" : "월별 공개 작품"}</h2>
        <Columns items={data.timeline} />
      </section>

      <div className="stats-grid">
        <section className="panel">
          <h2>학년별 공개 작품</h2>
          <Bars items={data.byGrade} />
        </section>
        <section className="panel">
          <h2>기수별 공개 작품</h2>
          <Bars items={data.byCohort} />
        </section>
        <section className="panel">
          <h2>많이 쓴 AI 도구</h2>
          <Bars items={data.aiTools} unit="회" />
        </section>
        <section className="panel">
          <h2>많이 쓴 기술</h2>
          <Bars items={data.techTags} unit="회" />
        </section>
        <section className="panel">
          <h2>학년별 참여율 ({p.year}학년도)</h2>
          <Bars
            items={p.byGrade.map((g) => ({ label: `${g.label} (${g.withWork}/${g.enrolled}명)`, value: pct(g.withWork, g.enrolled) }))}
            unit="%"
            empty="재학생이 없습니다."
          />
        </section>
      </div>

      {data.year !== "all" && (
        <section className="panel">
          <h2>과제별 제출률</h2>
          {data.assignments.length === 0 ? (
            <p className="muted small">이 학년도에 만든 과제가 없습니다.</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>과제</th>
                    <th>대상</th>
                    <th>공개된 학생</th>
                    <th>제출(승인 전 포함)</th>
                    <th style={{ width: "30%" }}>제출률</th>
                  </tr>
                </thead>
                <tbody>
                  {data.assignments.map((a) => (
                    <tr key={a.id}>
                      <td>
                        {a.title} {!a.isOpen && <span className="badge badge-draft">마감</span>}
                      </td>
                      <td className="nowrap">
                        {a.grade ? `${a.grade}학년` : "전 학년"} {a.target}명
                      </td>
                      <td>{a.approved}명</td>
                      <td>{a.total}명</td>
                      <td>
                        <span className="rate" title={`${pct(a.total, a.target)}%`}>
                          <span className="hbar-track">
                            <span className="hbar-fill" style={{ width: `${Math.min(100, pct(a.total, a.target))}%` }} />
                          </span>
                          <span className="hbar-value">{pct(a.total, a.target)}%</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
