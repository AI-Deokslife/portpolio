import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, errorMessage, standingLabel, type StudentStatus, type WorkCardData } from "../api";
import { WorkCard } from "../components";

interface CohortData {
  cohort: number;
  status: StudentStatus;
  grade: number;
  students: { code: string; name: string; works: number }[];
  works: WorkCardData[];
}

export default function CohortPage() {
  const { year } = useParams();
  const [data, setData] = useState<CohortData | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setData(null);
    api
      .get<CohortData>(`/api/cohorts/${year}`)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, [year]);

  if (error) return <p className="center error">{error}</p>;
  if (!data) return <p className="center muted">불러오는 중…</p>;

  const grades = [...new Set(data.works.map((w) => w.grade))].sort((a, b) => a - b);

  return (
    <div>
      <p className="small">
        <Link to="/cohorts">← 기수관</Link>
      </p>
      <section className="hero">
        <h1>{data.cohort}학번</h1>
        <p className="muted">
          {data.status === "graduated" ? "졸업 기수" : standingLabel(data.status, data.grade)} · 작품 {data.works.length}개 · 학생{" "}
          {data.students.length}명
        </p>
      </section>

      <h2>학생</h2>
      <div className="student-chips">
        {data.students.map((s) => (
          <Link key={s.code} to={`/s/${s.code}`} className="student-chip">
            {s.name} <span className="muted small">{s.works}</span>
          </Link>
        ))}
      </div>

      {grades.map((g) => (
        <section key={g}>
          <h2>{g}학년 때 만든 작품</h2>
          <div className="grid">
            {data.works
              .filter((w) => w.grade === g)
              .map((w) => (
                <WorkCard key={w.id} w={w} />
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}
