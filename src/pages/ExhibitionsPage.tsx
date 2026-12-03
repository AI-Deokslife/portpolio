import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage, formatDate, KIND_LABEL, type Collection } from "../api";
import { Cover } from "../components";

/** 전시관: 공개된 컬렉션 목록 */
export default function ExhibitionsPage() {
  const [list, setList] = useState<Collection[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .get<{ collections: Collection[] }>("/api/collections")
      .then((r) => setList(r.collections))
      .catch((e) => setError(errorMessage(e)));
  }, []);

  return (
    <div>
      <section className="hero">
        <h1>
          선생님이 고른 <em>전시관</em>
        </h1>
        <p className="muted">이달의 작품, 축제 전시작 등 주제별로 모은 작품을 만나 보세요.</p>
      </section>
      {error && <p className="error">{error}</p>}
      {list?.length === 0 && <p className="center muted">아직 공개된 전시가 없습니다.</p>}
      <div className="grid">
        {list?.map((c) => (
          <Link key={c.id} to={`/collections/${c.id}`} className="card work-card">
            <span className="card-sticker">{KIND_LABEL[c.kind]}</span>
            <Cover id={c.coverId} alt={c.title} />
            <div className="card-body">
              <div className="card-title">{c.title}</div>
              <div className="muted small">
                작품 {c.itemCount}개 · {formatDate(c.createdAt)}
              </div>
              {c.description && <p className="small clamp-2">{c.description}</p>}
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
