import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, errorMessage, fileUrl, KIND_LABEL, type Collection, type CollectionWork } from "../api";
import { absoluteUrl, QR } from "../qr";

const REFRESH_MS = 5 * 60 * 1000; // 전시 중에도 5분마다 목록 새로고침 (공개 중단 작품 반영)

/**
 * 축제 전시 모드: 큰 화면(TV·프로젝터)에서 자동으로 넘어가는 슬라이드쇼.
 * 키보드 ←/→ 이동, 스페이스 일시정지, F 전체 화면. 화면을 누르면 조작 버튼이 나타난다.
 */
export default function ExhibitPage() {
  const { id } = useParams();
  const [collection, setCollection] = useState<Collection | null>(null);
  const [works, setWorks] = useState<CollectionWork[]>([]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [error, setError] = useState("");
  const hideTimer = useRef<number>(0);

  const load = useCallback(() => {
    api
      .get<{ collection: Collection; works: CollectionWork[] }>(`/api/collections/${id}`)
      .then((r) => {
        setCollection(r.collection);
        setWorks(r.works);
        setIndex((i) => (r.works.length ? i % r.works.length : 0));
      })
      .catch((e) => setError(errorMessage(e)));
  }, [id]);

  useEffect(() => {
    load();
    const t = window.setInterval(load, REFRESH_MS);
    return () => window.clearInterval(t);
  }, [load]);

  const next = useCallback(() => setIndex((i) => (works.length ? (i + 1) % works.length : 0)), [works.length]);
  const prev = useCallback(() => setIndex((i) => (works.length ? (i - 1 + works.length) % works.length : 0)), [works.length]);

  // 자동 넘김
  useEffect(() => {
    if (paused || works.length < 2 || !collection) return;
    const t = window.setTimeout(next, collection.slideSeconds * 1000);
    return () => window.clearTimeout(t);
  }, [index, paused, works.length, collection, next]);

  const poke = useCallback(() => {
    setShowControls(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setShowControls(false), 4000);
  }, []);

  useEffect(() => {
    poke();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") prev();
      else if (e.key === " ") {
        e.preventDefault();
        setPaused((p) => !p);
      } else if (e.key.toLowerCase() === "f") toggleFullscreen();
      poke();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, poke]);

  if (error) return <div className="exhibit exhibit-empty">{error}</div>;
  if (!collection) return <div className="exhibit exhibit-empty">불러오는 중…</div>;
  if (!works.length)
    return (
      <div className="exhibit exhibit-empty">
        전시할 작품이 없습니다. <Link to={`/collections/${id}`}>돌아가기</Link>
      </div>
    );

  const w = works[index];
  const workUrl = absoluteUrl(`/works/${w.id}`);

  return (
    <div className={`exhibit ${showControls ? "" : "hide-cursor"}`} onMouseMove={poke} onClick={poke}>
      <header className="exhibit-top">
        <span className="exhibit-brand">
          ● 은평메디텍고등학교 <span className="exhibit-dept">스마트AI과</span> 작품 아카이브
        </span>
        <span className="exhibit-collection">
          {KIND_LABEL[collection.kind]} · {collection.title}
        </span>
      </header>

      <main className="exhibit-main" key={w.id}>
        <div className="exhibit-media">
          {w.coverId ? <img src={fileUrl(w.coverId)} alt={w.title} /> : <div className="exhibit-noimg">이미지 없음</div>}
          <span className="exhibit-sticker">{w.grade}학년 작품</span>
        </div>
        <aside className="exhibit-info">
          <h1>{w.title}</h1>
          <p className="exhibit-author">
            {w.author}
            {w.coauthors > 0 && ` 외 ${w.coauthors}명`} · {w.cohort}학번
          </p>
          {w.summary && <p className="exhibit-summary">{w.summary}</p>}
          <div className="exhibit-tags">
            {w.aiTools.map((t) => (
              <span key={t} className="tag tag-ai">
                {t}
              </span>
            ))}
            {w.techTags.map((t) => (
              <span key={t} className="tag">
                {t}
              </span>
            ))}
          </div>
          <div className="exhibit-qr">
            <QR url={workUrl} size={150} />
            <div>
              <strong>폰으로 찍어 보세요!</strong>
              <p>
                작품 설명과 시연 영상{w.hasDemo ? ", 직접 체험하기" : ""}를
                <br />
                바로 볼 수 있어요.
              </p>
            </div>
          </div>
        </aside>
      </main>

      <footer className="exhibit-bottom">
        <div className="exhibit-dots">
          {works.map((x, i) => (
            <button key={x.id} className={i === index ? "on" : ""} onClick={() => setIndex(i)} aria-label={`${i + 1}번째 작품`} />
          ))}
        </div>
        <span className="exhibit-count">
          {index + 1} / {works.length}
        </span>
      </footer>

      {!paused && works.length > 1 && (
        <div className="exhibit-progress" key={`${w.id}-${index}`} style={{ animationDuration: `${collection.slideSeconds}s` }} />
      )}

      <div className={`exhibit-controls ${showControls ? "show" : ""}`}>
        <button onClick={prev}>◀ 이전</button>
        <button onClick={() => setPaused((p) => !p)}>{paused ? "▶ 재생" : "❚❚ 일시정지"}</button>
        <button onClick={next}>다음 ▶</button>
        <button onClick={toggleFullscreen}>⛶ 전체 화면</button>
        <Link to={`/collections/${id}`}>✕ 나가기</Link>
      </div>
    </div>
  );
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen?.().catch(() => {});
}
