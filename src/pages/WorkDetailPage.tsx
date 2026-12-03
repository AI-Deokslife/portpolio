import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, downloadUrl, errorMessage, fileUrl, formatDate, formatSize, type WorkDetail, type WorkFile } from "../api";
import { isStaffRole, useAuth } from "../auth";
import { StatusBadge } from "../components";
import { youtubeId } from "../../shared/youtube";

const KIND_LABEL = { cover: "대표 이미지", screenshot: "스크린샷", video: "시연 영상", source: "소스코드" } as const;
const noMenu = (e: React.MouseEvent) => e.preventDefault();

export default function WorkDetailPage() {
  const { id } = useParams();
  const { me } = useAuth();
  const navigate = useNavigate();
  const [work, setWork] = useState<WorkDetail | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () =>
    api
      .get<{ work: WorkDetail }>(`/api/works/${id}`)
      .then((r) => setWork(r.work))
      .catch((e) => setError(errorMessage(e)));

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (error) return <p className="center error">{error}</p>;
  if (!work) return <p className="center muted">불러오는 중…</p>;

  const cover = work.files.find((f) => f.kind === "cover");
  const screenshots = work.files.filter((f) => f.kind === "screenshot");
  const video = work.files.find((f) => f.kind === "video");
  const yt = youtubeId(work.youtubeUrl);
  const staff = isStaffRole(me);

  async function staffAction(path: string, body: unknown, confirmMsg: string) {
    if (!confirm(confirmMsg)) return;
    setBusy(true);
    try {
      await api.post(path, body);
      await load();
    } catch (e) {
      alert(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="detail">
      <div className="detail-head">
        <div>
          <h1>{work.title}</h1>
          <p className="muted">
            {work.authors.map((a, i) => (
              <span key={a.code}>
                {i > 0 && ", "}
                <Link to={`/s/${a.code}`}>{a.name}</Link>
              </span>
            ))}{" "}
            · {work.schoolYear}학년도 {work.grade}학년 작품
            {work.approvedAt && ` · ${formatDate(work.approvedAt)} 공개`}
          </p>
          {work.assignment && <p className="small"><span className="tag">과제</span> {work.assignment.title}</p>}
        </div>
        <div className="row">
          {work.status !== "approved" && <StatusBadge status={work.status} />}
          {work.canEdit && (
            <Link className="btn btn-sm" to={`/me/works/${work.id}/edit`}>
              수정
            </Link>
          )}
        </div>
      </div>

      {work.canDownload && work.review?.result === "rejected" && (
        <div className="notice notice-error">
          <strong>반려 사유</strong> ({work.review.teacher_name ?? "선생님"}): {work.review.reason}
        </div>
      )}

      {cover && (
        <img className="detail-cover" src={fileUrl(cover.id)} alt={work.title} draggable={false} onContextMenu={noMenu} />
      )}

      <div className="detail-actions">
        {work.demoUrl && (
          <a className="btn btn-accent" href={work.demoUrl} target="_blank" rel="noopener noreferrer nofollow">
            ▶ 체험하기
          </a>
        )}
        {work.githubUrl && (
          <a className="btn" href={work.githubUrl} target="_blank" rel="noopener noreferrer nofollow">
            GitHub (본인·교사만 보임)
          </a>
        )}
      </div>

      <section>
        <h2>작품 소개</h2>
        <p className="prewrap">{work.description || <span className="muted">작성된 설명이 없습니다.</span>}</p>
      </section>

      {(yt || video) && (
        <section>
          <h2>시연 영상</h2>
          {yt && (
            <div className="video-wrap">
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${yt}`}
                title="시연 영상"
                allow="accelerometer; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
          )}
          {video && (
            <video
              className="video"
              src={fileUrl(video.id)}
              controls
              preload="metadata"
              controlsList={work.canDownload ? undefined : "nodownload"}
              onContextMenu={work.canDownload ? undefined : noMenu}
            />
          )}
        </section>
      )}

      <section>
        <h2>AI 활용 과정</h2>
        <div className="tags">
          {work.aiTools.map((t) => (
            <span key={t} className="tag tag-ai">
              {t}
            </span>
          ))}
        </div>
        <p className="prewrap">{work.aiProcess}</p>
      </section>

      <section>
        <h2>사용 기술</h2>
        <div className="tags">
          {work.techTags.map((t) => (
            <span key={t} className="tag">
              {t}
            </span>
          ))}
        </div>
      </section>

      {screenshots.length > 0 && (
        <section>
          <h2>스크린샷</h2>
          <div className="shots">
            {screenshots.map((s) => (
              <img key={s.id} src={fileUrl(s.id)} alt="스크린샷" loading="lazy" draggable={false} onContextMenu={noMenu} />
            ))}
          </div>
        </section>
      )}

      <section>
        <h2>파일</h2>
        {work.canDownload ? (
          <FileList files={work.files} />
        ) : (
          <p className="muted small">
            {work.hasSource ? "소스코드가 첨부되어 있습니다. " : ""}원본 파일은 제작 학생과 교사만 받을 수 있습니다.
          </p>
        )}
      </section>

      {staff && (
        <section className="staff-box">
          <h2>교사 도구</h2>
          {work.createdByTeacher && <p className="muted small">{work.createdByTeacher} 선생님이 학생 대신 등록한 작품입니다.</p>}
          <div className="row">
            <Link className="btn btn-sm" to={`/admin/works/${work.id}/edit`}>
              교사 수정
            </Link>
            {work.status === "approved" && (
              <button
                className="btn btn-sm"
                disabled={busy}
                onClick={() => {
                  const reason = prompt("공개 중단 사유 (학생에게 표시됩니다)");
                  if (reason) staffAction(`/api/admin/works/${work.id}/unpublish`, { reason }, "공개를 중단할까요?");
                }}
              >
                공개 중단
              </button>
            )}
            {work.status === "pending" && (
              <Link className="btn btn-sm" to="/admin/reviews">
                승인 화면으로
              </Link>
            )}
            <button
              className="btn btn-sm btn-danger"
              disabled={busy}
              onClick={async () => {
                if (!confirm("작품과 첨부 파일을 완전히 삭제합니다. 되돌릴 수 없습니다. 계속할까요?")) return;
                try {
                  await api.del(`/api/admin/works/${work.id}`);
                  navigate("/");
                } catch (e) {
                  alert(errorMessage(e));
                }
              }}
            >
              작품 삭제
            </button>
          </div>
        </section>
      )}
    </article>
  );
}

function FileList({ files }: { files: WorkFile[] }) {
  if (!files.length) return <p className="muted small">첨부 파일이 없습니다.</p>;
  return (
    <ul className="file-list">
      {files.map((f) => (
        <li key={f.id}>
          <span className="tag">{KIND_LABEL[f.kind]}</span> {f.originalName}{" "}
          <span className="muted small">({formatSize(f.size)})</span>{" "}
          <a href={downloadUrl(f.id)} className="small">
            다운로드
          </a>
        </li>
      ))}
    </ul>
  );
}
