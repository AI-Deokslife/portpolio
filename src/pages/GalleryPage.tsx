import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, errorMessage, type Collection, type CollectionWork, type WorkCardData } from "../api";
import { WorkCard } from "../components";

export default function GalleryPage() {
  const [params, setParams] = useSearchParams();
  const cohort = params.get("cohort") ?? "";
  const grade = params.get("grade") ?? "";
  const q = params.get("q") ?? "";
  const [query, setQuery] = useState(q);
  const [cohorts, setCohorts] = useState<{ cohort: number; count: number }[]>([]);
  const [programYears, setProgramYears] = useState(3);
  const [works, setWorks] = useState<WorkCardData[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [featured, setFeatured] = useState<{ collection: Collection | null; works: CollectionWork[] } | null>(null);

  useEffect(() => {
    api
      .get<{ collection: Collection | null; works: CollectionWork[] }>("/api/featured")
      .then(setFeatured)
      .catch(() => {});
    api
      .get<{ cohorts: { cohort: number; count: number }[]; programYears: number }>("/api/cohorts")
      .then((r) => {
        setCohorts(r.cohorts);
        setProgramYears(r.programYears);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setQuery(q);
    load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cohort, grade, q]);

  async function load(p: number) {
    setLoading(true);
    setError("");
    try {
      const sp = new URLSearchParams({ page: String(p) });
      if (cohort) sp.set("cohort", cohort);
      if (grade) sp.set("grade", grade);
      if (q) sp.set("q", q);
      const r = await api.get<{ works: WorkCardData[]; hasMore: boolean }>(`/api/works?${sp}`);
      setWorks((prev) => (p === 1 ? r.works : [...prev, ...r.works]));
      setHasMore(r.hasMore);
      setPage(p);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  };

  return (
    <div>
      <section className="hero">
        <h1>
          <span className="hero-dept">스마트AI과</span> 학생들의 <em>AI 작품</em>
        </h1>
        <p className="muted">학생들이 생성형 AI를 활용해 직접 기획하고 만든 작품을 모았습니다.</p>
      </section>

      {featured?.collection && !cohort && !grade && !q && (
        <section className="featured">
          <div className="featured-head">
            <h2>
              <span className="featured-badge">이달의 작품</span> {featured.collection.title}
            </h2>
            <Link to={`/collections/${featured.collection.id}`} className="small">
              전체 보기 →
            </Link>
          </div>
          <div className="featured-row">
            {featured.works.map((w) => (
              <WorkCard key={w.id} w={w} />
            ))}
          </div>
        </section>
      )}

      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault();
          setFilter("q", query.trim());
        }}
      >
        <select value={cohort} onChange={(e) => setFilter("cohort", e.target.value)} aria-label="기수">
          <option value="">전체 기수</option>
          {cohorts.map((c) => (
            <option key={c.cohort} value={c.cohort}>
              {c.cohort}학번 ({c.count})
            </option>
          ))}
        </select>
        <select value={grade} onChange={(e) => setFilter("grade", e.target.value)} aria-label="학년">
          <option value="">전체 학년</option>
          {Array.from({ length: programYears }, (_, i) => i + 1).map((g) => (
            <option key={g} value={g}>
              {g}학년 작품
            </option>
          ))}
        </select>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="제목, 기술(Python…), AI 도구로 검색"
        />
        <button className="btn">검색</button>
      </form>

      {error && <p className="error">{error}</p>}
      {!loading && works.length === 0 && !error && <p className="center muted">아직 공개된 작품이 없습니다.</p>}
      <div className="grid">
        {works.map((w) => (
          <WorkCard key={w.id} w={w} />
        ))}
      </div>
      {loading && <p className="center muted">불러오는 중…</p>}
      {hasMore && !loading && (
        <div className="center">
          <button className="btn btn-ghost" onClick={() => load(page + 1)}>
            더 보기
          </button>
        </div>
      )}
    </div>
  );
}
