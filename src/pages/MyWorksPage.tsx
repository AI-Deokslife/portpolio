import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage, formatDate, STATUS_LABEL, type WorkStatus } from "../api";
import { useAuth } from "../auth";
import { Cover, StatusBadge } from "../components";

interface MyWork {
  id: number;
  title: string;
  status: WorkStatus;
  grade: number;
  updatedAt: string;
  approvedAt: string | null;
  isOwner: boolean;
  coverId: string | null;
  rejectReason: string | null;
}

export default function MyWorksPage() {
  const { me } = useAuth();
  const [works, setWorks] = useState<MyWork[] | null>(null);
  const [error, setError] = useState("");
  const canWrite = !!me?.student?.canWrite;

  useEffect(() => {
    api
      .get<{ works: MyWork[] }>("/api/me/works")
      .then((r) => setWorks(r.works))
      .catch((e) => setError(errorMessage(e)));
  }, []);

  const byGrade = new Map<number, MyWork[]>();
  for (const w of works ?? []) byGrade.set(w.grade, [...(byGrade.get(w.grade) ?? []), w]);
  const grades = [...byGrade.keys()].sort((a, b) => b - a);
  const approved = (works ?? []).filter((w) => w.status === "approved").length;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>내 작품</h1>
          <p className="muted">
            공개된 작품 {approved}개 · 전체 {works?.length ?? 0}개
          </p>
        </div>
        <div className="row">
          {!!works?.length && (
            <a href="/api/me/export" className="btn" title="작품정보와 첨부 파일 원본을 zip으로 받습니다">
              전체 받기 (zip)
            </a>
          )}
          {me?.student && (
            <Link to={`/s/${me.student.code}`} className="btn">
              내 공개 페이지
            </Link>
          )}
          {canWrite && (
            <Link to="/me/works/new" className="btn btn-accent">
              + 새 작품 등록
            </Link>
          )}
        </div>
      </div>

      {me?.student && !canWrite && (
        <div className="notice">
          {STATUS_LABEL[me.student.status]} 상태라 새 작품을 등록하거나 수정할 수 없습니다. 내 작품 보기와 원본 다운로드는 계속
          가능합니다.
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {works && works.length === 0 && <p className="center muted">아직 등록한 작품이 없습니다.</p>}

      {grades.map((g) => (
        <section key={g}>
          <h2>{g}학년 작품</h2>
          <div className="list">
            {byGrade.get(g)!.map((w) => (
              <div key={w.id} className="list-item">
                <Cover id={w.coverId} alt={w.title} />
                <div className="list-body">
                  <div className="row">
                    <Link to={`/works/${w.id}`} className="card-title">
                      {w.title}
                    </Link>
                    <StatusBadge status={w.status} />
                    {!w.isOwner && <span className="tag">공동 제작</span>}
                  </div>
                  <div className="muted small">
                    {w.approvedAt ? `${formatDate(w.approvedAt)} 공개` : `${formatDate(w.updatedAt)} 수정`}
                  </div>
                  {w.rejectReason && <div className="error small">반려 사유: {w.rejectReason}</div>}
                </div>
                {canWrite && w.isOwner && (
                  <Link to={`/me/works/${w.id}/edit`} className="btn btn-sm">
                    수정
                  </Link>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
