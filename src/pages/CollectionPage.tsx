import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, errorMessage, KIND_LABEL, type Collection, type CollectionWork } from "../api";
import { isStaffRole, useAuth } from "../auth";
import { WorkCard } from "../components";

export default function CollectionPage() {
  const { id } = useParams();
  const { me } = useAuth();
  const [data, setData] = useState<{ collection: Collection; works: CollectionWork[] } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .get<{ collection: Collection; works: CollectionWork[] }>(`/api/collections/${id}`)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, [id]);

  if (error) return <p className="center error">{error}</p>;
  if (!data) return <p className="center muted">불러오는 중…</p>;
  const { collection: c, works } = data;

  return (
    <div>
      <p className="small">
        <Link to="/exhibitions">← 전시관</Link>
      </p>
      <section className="hero">
        <p className="hero-kicker">{KIND_LABEL[c.kind]}</p>
        <h1>{c.title}</h1>
        {c.description && <p className="muted prewrap">{c.description}</p>}
        <div className="row hero-actions">
          {works.length > 0 && (
            <Link to={`/exhibit/${c.id}`} className="btn btn-accent">
              ▶ 전시 모드 (슬라이드쇼)
            </Link>
          )}
          {isStaffRole(me) && (
            <>
              <Link to={`/collections/${c.id}/print`} className="btn btn-on-dark">
                QR 카드 인쇄
              </Link>
              <Link to={`/admin/collections/${c.id}`} className="btn btn-on-dark">
                편집
              </Link>
            </>
          )}
        </div>
        {!c.isPublic && <p className="small">🔒 비공개 컬렉션 (교사에게만 보임)</p>}
      </section>
      {works.length === 0 && <p className="center muted">아직 담긴 작품이 없습니다.</p>}
      <div className="grid">
        {works.map((w) => (
          <WorkCard key={w.id} w={w} />
        ))}
      </div>
    </div>
  );
}
