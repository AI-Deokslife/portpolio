import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, errorMessage, fileUrl, type Collection, type CollectionWork } from "../api";
import { absoluteUrl, QR } from "../qr";

/** 축제용 작품 안내 카드 인쇄 (A4 한 장에 4개). 작품 옆에 붙여 두면 관람객이 QR로 상세 페이지를 본다. */
export default function PrintPage() {
  const { id } = useParams();
  const [data, setData] = useState<{ collection: Collection; works: CollectionWork[] } | null>(null);
  const [error, setError] = useState("");
  const [withImage, setWithImage] = useState(true);

  useEffect(() => {
    api
      .get<{ collection: Collection; works: CollectionWork[] }>(`/api/collections/${id}`)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, [id]);

  if (error) return <p className="center error">{error}</p>;
  if (!data) return <p className="center muted">불러오는 중…</p>;

  return (
    <div className="print-root">
      <div className="print-toolbar no-print">
        <Link to={`/collections/${id}`}>← 돌아가기</Link>
        <strong>{data.collection.title}</strong> — 작품 {data.works.length}개 (A4 한 장에 4개)
        <label className="check">
          <input type="checkbox" checked={withImage} onChange={(e) => setWithImage(e.target.checked)} />
          <span>대표 이미지 넣기</span>
        </label>
        <button className="btn btn-primary" onClick={() => window.print()}>
          🖨 인쇄하기
        </button>
      </div>
      <div className="print-sheet">
        {data.works.map((w) => (
          <article key={w.id} className="print-card">
            {withImage && w.coverId && <img src={fileUrl(w.coverId)} alt="" className="print-cover" />}
            <div className="print-body">
              <div className="print-text">
                <span className="print-sticker">{w.grade}학년 작품</span>
                <h2>{w.title}</h2>
                <p className="print-author">
                  {w.author}
                  {w.coauthors > 0 && ` 외 ${w.coauthors}명`}
                </p>
                <p className="print-tags">{[...w.aiTools, ...w.techTags].join(" · ")}</p>
              </div>
              <div className="print-qr">
                <QR url={absoluteUrl(`/works/${w.id}`)} size={110} />
                <span>QR로 작품 보기</span>
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
