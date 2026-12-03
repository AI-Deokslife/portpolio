import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, errorMessage, formatDate, standingLabel, type StudentStatus, type WorkCardData } from "../api";
import { WorkCard } from "../components";

interface StudentData {
  code: string;
  name: string;
  cohort: number;
  status: StudentStatus;
  grade: number;
  isSelf: boolean;
  stats: {
    total: number;
    firstApprovedAt: string | null;
    techTags: { name: string; count: number }[];
    aiTools: { name: string; count: number }[];
  };
  works: WorkCardData[];
}

/** 학생 개인 페이지: 학년별 성장 타임라인 */
export default function StudentPage() {
  const { code } = useParams();
  const [data, setData] = useState<StudentData | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setData(null);
    setError("");
    api
      .get<StudentData>(`/api/students/${code}`)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, [code]);

  if (error) return <p className="center error">{error}</p>;
  if (!data) return <p className="center muted">불러오는 중…</p>;

  const grades = [...new Set(data.works.map((w) => w.grade))].sort((a, b) => a - b);

  return (
    <div className="student-page">
      <p className="small">
        <Link to={`/cohorts/${data.cohort}`}>← {data.cohort}학번</Link>
      </p>
      <section className="profile">
        <div className="avatar" aria-hidden>
          {data.name.slice(0, 1)}
        </div>
        <div>
          <h1>{data.name}</h1>
          <p className="muted">
            {data.cohort}학번 · {standingLabel(data.status, data.grade)}
            {data.stats.firstApprovedAt && ` · ${formatDate(data.stats.firstApprovedAt)} 첫 작품 공개`}
          </p>
          {data.isSelf && <p className="small notice">내 공개 페이지입니다. 다른 사람에게는 이름이 가려져 보입니다.</p>}
        </div>
      </section>

      <div className="stat-row">
        <div className="stat">
          <div className="stat-num">{data.stats.total}</div>
          <div className="muted small">공개 작품</div>
        </div>
        <div className="stat wide">
          <div className="muted small">많이 쓴 기술</div>
          <div className="tags">
            {data.stats.techTags.slice(0, 8).map((t) => (
              <span key={t.name} className="tag">
                {t.name} <span className="muted">{t.count}</span>
              </span>
            ))}
          </div>
        </div>
        <div className="stat wide">
          <div className="muted small">활용한 AI 도구</div>
          <div className="tags">
            {data.stats.aiTools.slice(0, 8).map((t) => (
              <span key={t.name} className="tag tag-ai">
                {t.name} <span className="muted">{t.count}</span>
              </span>
            ))}
          </div>
        </div>
      </div>

      {data.works.length === 0 && <p className="center muted">아직 공개된 작품이 없습니다.</p>}

      <div className="timeline">
        {grades.map((g) => {
          const list = data.works.filter((w) => w.grade === g);
          return (
            <section key={g} className="timeline-step">
              <div className="timeline-marker">{g}학년</div>
              <div className="timeline-body">
                <p className="muted small">{list.length}개 작품</p>
                <div className="grid">
                  {list.map((w) => (
                    <WorkCard key={w.id} w={w} />
                  ))}
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
