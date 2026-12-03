import { useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { fileUrl, WORK_STATUS_LABEL, type WorkCardData, type WorkStatus } from "./api";

export function StatusBadge({ status }: { status: WorkStatus }) {
  return <span className={`badge badge-${status}`}>{WORK_STATUS_LABEL[status]}</span>;
}

export function Cover({ id, alt }: { id: string | null; alt: string }) {
  if (!id) return <div className="cover cover-empty">이미지 없음</div>;
  return (
    <img
      className="cover"
      src={fileUrl(id)}
      alt={alt}
      loading="lazy"
      draggable={false}
      onContextMenu={(e) => e.preventDefault()}
    />
  );
}

export function WorkCard({ w }: { w: WorkCardData }) {
  return (
    <Link to={`/works/${w.id}`} className="card work-card">
      <span className="card-sticker">{w.grade}학년</span>
      <Cover id={w.coverId} alt={w.title} />
      <div className="card-body">
        <div className="card-title">{w.title}</div>
        <div className="muted small">
          {w.author}
          {w.coauthors > 0 && ` 외 ${w.coauthors}명`} · {w.cohort}학번
        </div>
        <div className="tags">
          {w.techTags.slice(0, 4).map((t) => (
            <span key={t} className="tag">
              {t}
            </span>
          ))}
        </div>
      </div>
    </Link>
  );
}

/** 엔터나 쉼표로 태그를 추가하는 입력칸 */
export function TagInput({
  value,
  onChange,
  suggestions = [],
  placeholder,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  suggestions?: string[];
  placeholder?: string;
}) {
  const [text, setText] = useState("");
  const add = (raw: string) => {
    const t = raw.trim().replace(/,$/, "");
    if (t && !value.some((v) => v.toLowerCase() === t.toLowerCase())) onChange([...value, t]);
    setText("");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return; // 한글 조합 중 엔터 무시
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      add(text);
    } else if (e.key === "Backspace" && !text && value.length) {
      onChange(value.slice(0, -1));
    }
  };
  return (
    <div>
      <div className="tag-input">
        {value.map((t) => (
          <span key={t} className="tag tag-removable">
            {t}
            <button type="button" aria-label={`${t} 삭제`} onClick={() => onChange(value.filter((v) => v !== t))}>
              ×
            </button>
          </span>
        ))}
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          onBlur={() => text && add(text)}
          placeholder={value.length ? "" : placeholder}
        />
      </div>
      {suggestions.length > 0 && (
        <div className="suggestions">
          {suggestions
            .filter((s) => !value.includes(s))
            .map((s) => (
              <button type="button" key={s} className="chip" onClick={() => onChange([...value, s])}>
                + {s}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

/** 임시 비밀번호 안내 (한 번만 표시) */
export function TempPasswordNotice({ rows, onClose }: { rows: { label: string; password: string }[]; onClose: () => void }) {
  const text = rows.map((r) => `${r.label}\t${r.password}`).join("\n");
  return (
    <div className="notice notice-warn">
      <strong>임시 비밀번호 — 이 화면을 닫으면 다시 볼 수 없습니다.</strong>
      <p className="small">학생(교사)은 첫 로그인 때 새 비밀번호로 바꿔야 합니다.</p>
      <table className="table compact">
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <td>{r.label}</td>
              <td>
                <code>{r.password}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row">
        <button className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(text)}>
          전체 복사 (엑셀에 붙여넣기 가능)
        </button>
        <button className="btn btn-ghost btn-sm" onClick={onClose}>
          닫기
        </button>
      </div>
    </div>
  );
}
