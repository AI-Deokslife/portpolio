import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage, standingLabel, type StudentStatus } from "../api";

interface Cohort {
  cohort: number;
  count: number;
  students: number;
  status: StudentStatus;
  grade: number;
}

export default function CohortsPage() {
  const [cohorts, setCohorts] = useState<Cohort[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .get<{ cohorts: Cohort[] }>("/api/cohorts")
      .then((r) => setCohorts(r.cohorts))
      .catch((e) => setError(errorMessage(e)));
  }, []);

  return (
    <div>
      <section className="hero">
        <h1>
          학번별 <em>기수관</em>
        </h1>
        <p className="muted">입학년도별로 학생들이 재학 중에 만든 작품을 모았습니다. 졸업한 기수의 작품도 계속 보관됩니다.</p>
      </section>
      {error && <p className="error">{error}</p>}
      {cohorts?.length === 0 && <p className="center muted">아직 공개된 작품이 없습니다.</p>}
      <div className="cohort-grid">
        {cohorts?.map((c) => (
          <Link key={c.cohort} to={`/cohorts/${c.cohort}`} className={`card cohort-card ${c.status === "graduated" ? "graduated" : ""}`}>
            <div className="cohort-year">{c.cohort}학번</div>
            <div className="muted small">{c.status === "graduated" ? "졸업 기수" : standingLabel(c.status, c.grade)}</div>
            <div className="cohort-stats">
              <span>
                <strong>{c.count}</strong> 작품
              </span>
              <span>
                <strong>{c.students}</strong> 명 참여
              </span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
