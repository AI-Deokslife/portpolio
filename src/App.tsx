import type { ReactNode } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { isStaffRole, useAuth } from "./auth";
import { STATUS_LABEL } from "./api";
import GalleryPage from "./pages/GalleryPage";
import WorkDetailPage from "./pages/WorkDetailPage";
import LoginPage from "./pages/LoginPage";
import ChangePasswordPage from "./pages/ChangePasswordPage";
import SetupPage from "./pages/SetupPage";
import MyWorksPage from "./pages/MyWorksPage";
import WorkEditPage from "./pages/WorkEditPage";
import ReviewsPage from "./pages/ReviewsPage";
import StudentsPage from "./pages/StudentsPage";
import TeachersPage from "./pages/TeachersPage";
import CohortsPage from "./pages/CohortsPage";
import CohortPage from "./pages/CohortPage";
import StudentPage from "./pages/StudentPage";
import ClassesPage from "./pages/ClassesPage";

function Header() {
  const { me, logout, multiClass } = useAuth();
  const navigate = useNavigate();
  const staff = isStaffRole(me);
  return (
    <header className="header">
      <div className="header-inner">
        <Link to="/" className="brand">
          학과 AI 작품 아카이브
        </Link>
        <nav className="nav">
          <NavLink to="/" end>
            갤러리
          </NavLink>
          <NavLink to="/cohorts">기수관</NavLink>
          {me?.role === "student" && <NavLink to="/me/works">내 작품</NavLink>}
          {staff && <NavLink to="/admin/reviews">승인 대기</NavLink>}
          {staff && <NavLink to="/admin/students">학생 관리</NavLink>}
          {(me?.role === "admin" || (staff && multiClass)) && <NavLink to="/admin/classes">반 관리</NavLink>}
          {me?.role === "admin" && <NavLink to="/admin/teachers">교사 관리</NavLink>}
        </nav>
        <div className="header-user">
          {me ? (
            <>
              <span className="muted small">
                {me.name}
                {me.student && ` · ${me.student.code} · ${STATUS_LABEL[me.student.status]}`}
                {me.student?.status === "enrolled" && ` ${me.student.grade}학년`}
              </span>
              <Link to="/change-password" className="small">
                비밀번호 변경
              </Link>
              <button
                className="btn btn-ghost btn-sm"
                onClick={async () => {
                  await logout();
                  navigate("/");
                }}
              >
                로그아웃
              </button>
            </>
          ) : (
            <Link to="/login" className="btn btn-sm">
              로그인
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}

/** 로그인·역할 확인. 임시 비밀번호 상태면 변경 화면으로 보낸다. */
function Guard({ children, role }: { children: ReactNode; role?: "student" | "staff" | "admin" }) {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <p className="center muted">불러오는 중…</p>;
  if (!me) return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  if (me.mustChangePassword) return <Navigate to="/change-password" replace />;
  const ok =
    !role ||
    (role === "student" && me.role === "student") ||
    (role === "staff" && isStaffRole(me)) ||
    (role === "admin" && me.role === "admin");
  if (!ok) return <p className="center">이 화면을 볼 권한이 없습니다.</p>;
  return <>{children}</>;
}

export default function App() {
  return (
    <>
      <Header />
      <main className="container">
        <Routes>
          <Route path="/" element={<GalleryPage />} />
          <Route path="/works/:id" element={<WorkDetailPage />} />
          <Route path="/cohorts" element={<CohortsPage />} />
          <Route path="/cohorts/:year" element={<CohortPage />} />
          <Route path="/s/:code" element={<StudentPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/setup" element={<SetupPage />} />
          <Route path="/change-password" element={<ChangePasswordPage />} />
          <Route path="/me/works" element={<Guard role="student"><MyWorksPage /></Guard>} />
          <Route path="/me/works/new" element={<Guard role="student"><WorkEditPage /></Guard>} />
          <Route path="/me/works/:id/edit" element={<Guard role="student"><WorkEditPage /></Guard>} />
          <Route path="/admin/reviews" element={<Guard role="staff"><ReviewsPage /></Guard>} />
          <Route path="/admin/students" element={<Guard role="staff"><StudentsPage /></Guard>} />
          <Route path="/admin/classes" element={<Guard role="staff"><ClassesPage /></Guard>} />
          <Route path="/admin/teachers" element={<Guard role="admin"><TeachersPage /></Guard>} />
          <Route path="*" element={<p className="center">없는 페이지입니다.</p>} />
        </Routes>
      </main>
      <footer className="footer muted small">
        작품 이미지·영상은 감상용으로만 제공됩니다. 원본 파일은 제작 학생과 교사만 받을 수 있습니다.
      </footer>
    </>
  );
}
