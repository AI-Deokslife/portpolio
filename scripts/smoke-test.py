#!/usr/bin/env python3
"""
로컬 API 전체 흐름 점검 스크립트.
사용법: 빈 로컬 DB로 `npm run dev` 실행 후 `python3 scripts/smoke-test.py`
(.dev.vars 에 SETUP_TOKEN="local-setup-token" 필요)
"""
import json
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
import io
import zipfile
from http.cookiejar import CookieJar

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8787"
PNG = bytes.fromhex("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b20000000049454e44ae426082")
ZIP = bytes.fromhex("504b0506000000000000000000000000000000000000")
failures = 0


class Client:
    def __init__(self):
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))

    def req(self, method, path, data=None, raw=None, headers=None, csrf=True):
        h = {"x-requested-with": "fetch"} if csrf else {}
        h.update(headers or {})
        body = raw
        if data is not None:
            body = json.dumps(data).encode()
            h["content-type"] = "application/json"
        r = urllib.request.Request(BASE + path, data=body, method=method, headers=h)
        try:
            with self.opener.open(r) as resp:
                return resp.status, resp.read(), resp.headers
        except urllib.error.HTTPError as e:
            return e.code, e.read(), e.headers

    def json(self, method, path, data=None, **kw):
        status, body, _ = self.req(method, path, data, **kw)
        try:
            return status, json.loads(body)
        except Exception:
            return status, body

    def upload(self, work_id, kind, filename, content, base="/api/me/works"):
        boundary = uuid.uuid4().hex
        parts = (
            f'--{boundary}\r\nContent-Disposition: form-data; name="kind"\r\n\r\n{kind}\r\n'
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
            f"Content-Type: application/octet-stream\r\n\r\n"
        ).encode() + content + f"\r\n--{boundary}--\r\n".encode()
        status, body, _ = self.req(
            "POST", f"{base}/{work_id}/files", raw=parts,
            headers={"content-type": f"multipart/form-data; boundary={boundary}"},
        )
        return status, json.loads(body)


def check(name, cond, detail=""):
    global failures
    print(("  ✅ " if cond else "  ❌ ") + name + ("" if cond else f"  → {detail}"))
    if not cond:
        failures += 1


admin, teacher, stu, other, anon = Client(), Client(), Client(), Client(), Client()

print("[초기 설정]")
s, b = anon.json("GET", "/api/auth/setup")
check("설정 필요 상태", s == 200 and b["needed"], b)
s, b = anon.json("POST", "/api/auth/setup", {"token": "wrong", "login_id": "admin", "name": "관리자", "password": "admin1234"})
check("틀린 토큰 거부", s == 403, b)
s, b = anon.json("POST", "/api/auth/setup", {"token": "local-setup-token", "login_id": "admin", "name": "관리자", "password": "admin1234"})
check("최고 관리자 생성", s == 200, b)
s, b = anon.json("POST", "/api/auth/setup", {"token": "local-setup-token", "login_id": "admin2", "name": "x", "password": "admin1234"})
check("두 번째 설정 거부", s == 400, b)

print("[CSRF / 로그인]")
s, b = admin.json("POST", "/api/auth/login", {"login_id": "admin", "password": "admin1234"}, csrf=False)
check("x-requested-with 없는 POST 거부", s == 403, b)
s, b = admin.json("POST", "/api/auth/login", {"login_id": "admin", "password": "nope"})
check("틀린 비밀번호 거부", s == 401, b)
s, b = admin.json("POST", "/api/auth/login", {"login_id": "admin", "password": "admin1234"})
check("관리자 로그인", s == 200, b)
s, b = admin.json("GET", "/api/auth/me")
check("me = admin", b["user"]["role"] == "admin" and not b["user"]["mustChangePassword"], b)

print("[교사 계정]")
s, b = admin.json("POST", "/api/admin/teachers", {"loginId": "teacher1", "name": "박선생"})
check("교사 생성 + 임시 비밀번호", s == 200 and len(b["tempPassword"]) == 8, b)
tpw = b["tempPassword"]
teacher.json("POST", "/api/auth/login", {"login_id": "teacher1", "password": tpw})
s, b = teacher.json("GET", "/api/admin/reviews")
check("첫 로그인 비밀번호 변경 전 차단", s == 403, b)
s, b = teacher.json("POST", "/api/auth/change-password", {"current": tpw, "next": "short"})
check("약한 비밀번호 거부", s == 400, b)
s, b = teacher.json("POST", "/api/auth/change-password", {"current": tpw, "next": "teacher1234"})
check("비밀번호 변경", s == 200, b)
s, b = teacher.json("GET", "/api/admin/teachers")
check("일반 교사는 교사 관리 불가", s == 403, b)
s, b = admin.json("PATCH", "/api/admin/teachers/1", {"role": "teacher"})
check("본인 관리자 해제 불가", s == 400, b)

print("[학생 일괄 등록]")
table = "로그인ID\t이름\t입학년도\t번호\ns2026001\t김민수\t2026\t1\ns2026002\t이준\t2026\t2\ns2023001\t남궁민수\t2023\t1"
s, b = teacher.json("POST", "/api/admin/students/bulk", {"text": table, "dryRun": True})
check("미리보기", s == 200 and len(b["preview"]) == 3, b)
s, b = teacher.json("POST", "/api/admin/students/bulk", {"text": table})
check("일괄 등록", s == 200 and len(b["created"]) == 3, b)
pw = {c["loginId"]: c["tempPassword"] for c in b["created"]}
s, b = teacher.json("POST", "/api/admin/students/bulk", {"text": table})
check("중복 등록 거부", s == 200 and len(b["errors"]) > 0 and not b["created"], b)
s, b = teacher.json("GET", "/api/admin/students")
by = {x["loginId"]: x for x in b["students"]}
check("2026학번 = 1학년 재학", by["s2026001"]["grade"] == 1 and by["s2026001"]["status"] == "enrolled", by["s2026001"])
check("2023학번 = 졸업", by["s2023001"]["status"] == "graduated", by["s2023001"])
check("교사에게 실명 표시", by["s2026001"]["name"] == "김민수")

for cl, lid, newpw in [(stu, "s2026001", "student1234"), (other, "s2026002", "student5678")]:
    cl.json("POST", "/api/auth/login", {"login_id": lid, "password": pw[lid]})
    cl.json("POST", "/api/auth/change-password", {"current": pw[lid], "next": newpw})

grad = Client()
grad.json("POST", "/api/auth/login", {"login_id": "s2023001", "password": pw["s2023001"]})
grad.json("POST", "/api/auth/change-password", {"current": pw["s2023001"], "next": "grad12345"})
s, b = grad.json("POST", "/api/me/works", {"title": "졸업생 작품"})
check("졸업생 작품 등록 불가", s == 403, b)
s, b = grad.json("GET", "/api/me/works")
check("졸업생 내 작품 보기 가능", s == 200, b)

print("[작품 등록]")
s, b = stu.json("POST", "/api/me/works", {"title": "AI 날씨 챗봇", "description": "설명", "aiTools": ["ChatGPT"],
                                           "aiProcess": "과정", "techTags": ["Python"], "githubUrl": "https://github.com/kimminsu/bot",
                                           "demoUrl": "javascript:alert(1)"})
check("위험한 링크 거부", s == 400, b)
s, b = stu.json("POST", "/api/me/works", {"title": "AI 날씨 챗봇", "description": "설명", "aiTools": ["ChatGPT"],
                                           "aiProcess": "과정", "techTags": ["Python"], "githubUrl": "https://github.com/kimminsu/bot",
                                           "youtubeUrl": "https://youtu.be/dQw4w9WgXcQ"})
check("작품 생성", s == 200, b)
wid = b["id"]
s, b = stu.json("POST", f"/api/me/works/{wid}/submit")
check("대표 이미지 없이 제출 거부", s == 400 and "대표 이미지" in b["error"], b)
s, b = stu.upload(wid, "cover", "fake.png", b"<html>not png</html>")
check("가짜 이미지 거부", s == 400, b)
s, b = stu.upload(wid, "source", "virus.exe", ZIP)
check("exe 거부", s == 400, b)
s, b = stu.upload(wid, "cover", "김민수_표지.png", PNG)
check("대표 이미지 업로드", s == 200, b)
cover_id = b["id"]
s, b = stu.upload(wid, "source", "김민수_소스.zip", ZIP)
check("소스 zip 업로드", s == 200, b)
source_id = b["id"]
s, b = other.json("PUT", f"/api/me/works/{wid}", {"title": "탈취"})
check("다른 학생 수정 불가", s == 404, b)

print("[승인 전 공개 여부]")
s, b = anon.json("GET", f"/api/works/{wid}")
check("작성 중 작품은 비공개", s == 404, b)
s, _, _ = anon.req("GET", f"/api/files/{cover_id}")
check("작성 중 파일 비공개", s == 404)

s, b = stu.json("POST", f"/api/me/works/{wid}/submit")
check("승인 요청", s == 200, b)
s, b = teacher.json("GET", "/api/admin/reviews")
check("승인 대기 목록에 실명", s == 200 and b["works"][0]["author"] == "김민수", b)
s, b = teacher.json("POST", f"/api/admin/works/{wid}/review", {"result": "approved"})
check("실명 확인 체크 없이 승인 불가", s == 400, b)
s, b = teacher.json("POST", f"/api/admin/works/{wid}/review", {"result": "rejected"})
check("사유 없이 반려 불가", s == 400, b)
s, b = teacher.json("POST", f"/api/admin/works/{wid}/review", {"result": "rejected", "reason": "GitHub 주소에 실명"})
check("반려", s == 200, b)
s, b = stu.json("GET", "/api/me/works")
check("학생에게 반려 사유 표시", b["works"][0]["rejectReason"] == "GitHub 주소에 실명", b)
stu.json("POST", f"/api/me/works/{wid}/submit")
s, b = teacher.json("POST", f"/api/admin/works/{wid}/review", {"result": "approved", "nameExposureChecked": True})
check("승인", s == 200, b)

print("[공개 화면 / 마스킹 / 다운로드 권한]")
s, b = anon.json("GET", "/api/works")
w = b["works"][0]
check("갤러리에 마스킹 이름", w["author"] == "김○○ (2026-01)", w)
check("갤러리 응답에 실명 없음", "김민수" not in json.dumps(b, ensure_ascii=False))
s, b = anon.json("GET", f"/api/works/{wid}")
d = b["work"]
txt = json.dumps(b, ensure_ascii=False)
check("상세 응답에 실명·원본파일명 없음", "김민수" not in txt and "kimminsu" not in txt, txt[:300])
check("방문자에게 GitHub 숨김", d["githubUrl"] is None)
check("방문자에게 소스 파일 숨김", all(f["kind"] != "source" for f in d["files"]) and d["hasSource"])
check("방문자 다운로드 불가 표시", d["canDownload"] is False)
s, b = anon.json("GET", "/api/works?q=" + urllib.parse.quote("김민수"))
check("실명 검색 불가", s == 200 and len(b["works"]) == 0, b)
s, _, h = anon.req("GET", f"/api/files/{cover_id}")
check("방문자 이미지 보기 가능", s == 200 and h["content-type"] == "image/png", s)
s, _, h = anon.req("GET", f"/api/files/{cover_id}", headers={"range": "bytes=0-9"})
check("Range 요청 206", s == 206 and h["content-range"].startswith("bytes 0-9/"), (s, dict(h)))
s, _, _ = anon.req("GET", f"/api/files/{cover_id}/download")
check("방문자 원본 다운로드 불가", s == 403)
s, _, _ = other.req("GET", f"/api/files/{source_id}/download")
check("다른 학생 다운로드 불가", s == 403)
s, _, _ = other.req("GET", f"/api/files/{source_id}")
check("다른 학생 소스 보기 불가", s == 404)
s, body, h = stu.req("GET", f"/api/files/{source_id}/download")
check("본인 다운로드 가능 + 원본 파일명", s == 200 and "filename*=UTF-8''" in h["content-disposition"], (s, dict(h)))
s, _, _ = teacher.req("GET", f"/api/files/{source_id}/download")
check("교사 다운로드 가능", s == 200)
s, b = stu.json("GET", f"/api/works/{wid}")
check("본인에게 GitHub 표시", b["work"]["githubUrl"] == "https://github.com/kimminsu/bot", b["work"]["githubUrl"])

print("[승인 후 수정 규칙]")
s, b = stu.json("PUT", f"/api/me/works/{wid}", {"title": "AI 날씨 챗봇 v2", "description": "설명 수정", "aiTools": ["ChatGPT"],
                                                 "aiProcess": "과정", "techTags": ["Python"], "githubUrl": "https://github.com/kimminsu/bot",
                                                 "youtubeUrl": "https://youtu.be/dQw4w9WgXcQ"})
check("글 수정은 공개 유지", s == 200 and b["resubmitted"] is False, b)
s, b = stu.json("PUT", f"/api/me/works/{wid}", {"title": "AI 날씨 챗봇 v2", "description": "설명 수정", "aiTools": ["ChatGPT"],
                                                 "aiProcess": "과정", "techTags": ["Python"], "githubUrl": "https://github.com/anon/bot",
                                                 "youtubeUrl": "https://youtu.be/dQw4w9WgXcQ"})
check("링크 변경은 재승인", s == 200 and b["resubmitted"] is True, b)
s, b = anon.json("GET", f"/api/works/{wid}")
check("재승인 대기 중 비공개", s == 404, b)
s, b = teacher.json("GET", "/api/admin/reviews")
check("재승인 요청 표시", b["works"][0]["isResubmission"] is True, b)

print("[비밀번호 초기화]")
sid = by["s2026001"]["id"]
s, b = teacher.json("POST", f"/api/admin/users/{sid}/reset-password")
check("교사가 학생 비밀번호 초기화", s == 200 and b["tempPassword"], b)
s, b = stu.json("GET", "/api/me/works")
check("초기화 후 기존 세션 끊김", s == 401, b)
s, b = teacher.json("POST", "/api/admin/users/1/reset-password")
check("일반 교사는 관리자 비밀번호 초기화 불가", s == 403, b)

print("[로그인 잠금]")
for _ in range(10):
    anon.json("POST", "/api/auth/login", {"login_id": "s2026002", "password": "wrong"})
s, b = other.json("POST", "/api/auth/login", {"login_id": "s2026002", "password": "student5678"})
check("10회 실패 후 잠금", s == 429, b)

print("[2단계: 공동 제작자]")
co = Client()
s, b = teacher.json("POST", "/api/admin/students", {"loginId": "s2026003", "name": "박서연", "admissionYear": 2026, "studentNo": 3})
co_pw = b["created"][0]["tempPassword"]
co.json("POST", "/api/auth/login", {"login_id": "s2026003", "password": co_pw})
co.json("POST", "/api/auth/change-password", {"current": co_pw, "next": "seoyeon1234"})
s, b = co.json("GET", "/api/me/lookup/2026-01")
check("학생코드 확인은 마스킹 이름만", s == 200 and b["name"] == "김○○ (2026-01)", b)
s, b = co.json("GET", "/api/me/lookup/2023-01")
check("졸업생은 공동 제작자 불가", s == 400, b)
s, b = co.json("GET", "/api/me/lookup/2026-03")
check("본인 코드 거부", s == 400, b)
s, b = co.json("POST", "/api/me/works", {"title": "팀 프로젝트", "description": "d", "aiTools": ["Claude"], "aiProcess": "p",
                                          "techTags": ["React"], "coauthorCodes": ["2026-09"]})
check("없는 학생코드 거부", s == 400, b)
s, b = co.json("POST", "/api/me/works", {"title": "팀 프로젝트", "description": "d", "aiTools": ["Claude"], "aiProcess": "p",
                                          "techTags": ["React"], "coauthorCodes": ["2026-02"]})
check("공동 제작자와 작품 생성", s == 200, b)
team = b["id"]
co.upload(team, "cover", "c.png", PNG)
s, b = co.upload(team, "source", "team.zip", ZIP)
team_src = b["id"]
co.json("POST", f"/api/me/works/{team}/submit")
s, b = teacher.json("GET", "/api/admin/reviews")
tw = [w for w in b["works"] if w["id"] == team][0]
check("승인 목록에 공동 제작자 수·반 표시", tw["coauthors"] == 1 and tw["classLabel"] == "1학년 1반", tw)
s, b = teacher.json("GET", f"/api/works/{team}")
check("교사에게 공동 제작자 실명", [a["name"] for a in b["work"]["authors"]] == ["박서연", "이준"], b["work"]["authors"])
teacher.json("POST", f"/api/admin/works/{team}/review", {"result": "approved", "nameExposureChecked": True})
s, b = other.json("POST", "/api/auth/login", {"login_id": "s2026002", "password": "student5678"})
other2 = Client()
teacher_reset = teacher.json("POST", f"/api/admin/users/{by['s2026002']['id']}/reset-password")[1]["tempPassword"]
other2.json("POST", "/api/auth/login", {"login_id": "s2026002", "password": teacher_reset})
other2.json("POST", "/api/auth/change-password", {"current": teacher_reset, "next": "junjun1234"})
s, b = other2.json("GET", "/api/me/works")
check("공동 제작자의 내 작품에 표시", any(w["id"] == team and not w["isOwner"] for w in b["works"]), b)
s, _, _ = other2.req("GET", f"/api/files/{team_src}/download")
check("공동 제작자 원본 다운로드 가능", s == 200)
s, b = other2.json("PUT", f"/api/me/works/{team}", {"title": "x"})
check("공동 제작자는 수정 불가", s == 404, b)
s, b = co.json("PUT", f"/api/me/works/{team}", {"title": "팀 프로젝트", "description": "d", "aiTools": ["Claude"], "aiProcess": "p",
                                                 "techTags": ["React"], "coauthorCodes": ["2026-02"]})
check("공동 제작자 그대로면 공개 유지", b.get("resubmitted") is False, b)
s, b = co.json("PUT", f"/api/me/works/{team}", {"title": "팀 프로젝트", "description": "d", "aiTools": ["Claude"], "aiProcess": "p",
                                                 "techTags": ["React"], "coauthorCodes": []})
check("공동 제작자 변경은 재승인", b.get("resubmitted") is True, b)
teacher.json("POST", f"/api/admin/works/{team}/review", {"result": "approved", "nameExposureChecked": True})
co.json("PUT", f"/api/me/works/{team}", {"title": "팀 프로젝트", "description": "d", "aiTools": ["Claude"], "aiProcess": "p",
                                         "techTags": ["React"], "coauthorCodes": ["2026-02"]})
teacher.json("POST", f"/api/admin/works/{team}/review", {"result": "approved", "nameExposureChecked": True})

print("[2단계: 기수관 / 학생 페이지]")
s, b = anon.json("GET", "/api/cohorts")
c26 = [c for c in b["cohorts"] if c["cohort"] == 2026]
check("기수 목록 + 재학 학년", c26 and c26[0]["status"] == "enrolled" and c26[0]["grade"] == 1, b)
s, b = anon.json("GET", "/api/cohorts/2026")
txt = json.dumps(b, ensure_ascii=False)
check("기수 페이지 학생 마스킹", s == 200 and "박서연" not in txt and "이준" not in txt and any(x["name"] == "박○○ (2026-03)" for x in b["students"]), txt[:300])
s, b = anon.json("GET", "/api/cohorts/2023")
check("공개 작품 없는 기수는 404", s == 404, b)
s, b = anon.json("GET", "/api/students/2026-02")
check("공동 제작 작품이 학생 페이지에 표시", s == 200 and any(w["id"] == team for w in b["works"]) and b["name"] == "이○ (2026-02)", b)
check("학생 페이지 기술 통계", b["stats"]["techTags"][0]["name"] == "React", b["stats"])
s, b = anon.json("GET", "/api/students/2023-01")
check("공개 작품 없는 학생은 404 (명단 보호)", s == 404, b)
s, b = grad.json("GET", "/api/students/2023-01")
check("본인은 작품 없어도 자기 페이지 보기", s == 200 and b["isSelf"] and b["name"] == "남궁민수", b)
s, b = anon.json("GET", "/api/works?cohort=2026")
check("갤러리 기수 필터", s == 200 and len(b["works"]) >= 1, b)

print("[2단계: 반 관리]")
s, b = teacher.json("GET", "/api/admin/classes")
g1 = [c for c in b["classes"] if c["grade"] == 1]
check("학년별 1반 자동 생성·배정", len(b["classes"]) == 3 and len(g1) == 1 and len(g1[0]["members"]) >= 3, b)
s, b = teacher.json("POST", "/api/admin/classes", {"grade": 1})
check("일반 교사는 반 추가 불가", s == 403, b)
s, b = admin.json("POST", "/api/admin/classes", {"grade": 1})
check("관리자 반 추가", s == 200, b)
s, b = admin.json("GET", "/api/auth/me")
check("여러 반 운영 표시", b["multiClass"] is True, b)
s, b = teacher.json("GET", "/api/admin/classes")
c1, c2 = [c for c in b["classes"] if c["grade"] == 1]
mover = c1["members"][0]["id"]
s, b = teacher.json("POST", f"/api/admin/classes/{c2['id']}/members", {"studentIds": [mover]})
check("학생 반 이동", s == 200, b)
s, b = teacher.json("PUT", f"/api/admin/classes/{c2['id']}/teachers", {"teacherIds": [2]})
check("담당 교사 지정", s == 200, b)
s, b = teacher.json("GET", "/api/admin/classes")
c1, c2 = [c for c in b["classes"] if c["grade"] == 1]
check("이동 결과 반영 (중복 소속 없음)", mover in [m["id"] for m in c2["members"]] and mover not in [m["id"] for m in c1["members"]] and c2["teacherIds"] == [2], b)
s, b = admin.json("DELETE", f"/api/admin/classes/{c2['id']}")
check("학생 있는 반 삭제 불가", s == 400, b)
s, b = teacher.json("GET", "/api/admin/students")
x = [st for st in b["students"] if st["id"] == mover][0]
check("학생 목록에 반 표시", x["classLabel"] == "1학년 2반", x)

print("[3단계: 과제]")
s, b = teacher.json("POST", "/api/admin/assignments", {"title": "AI 챗봇 만들기", "description": "설명", "grade": 1, "dueDate": "2026-12-20"})
check("과제 생성", s == 200, b)
aid = b["id"]
s, b = teacher.json("POST", "/api/admin/assignments", {"title": "2학년 과제", "grade": 2})
aid2 = b["id"]
s, b = co.json("GET", "/api/me/assignments")
titles = [a["title"] for a in b["assignments"]]
check("학생에게 자기 학년 과제만", "AI 챗봇 만들기" in titles and "2학년 과제" not in titles, b)
s, b = co.json("POST", "/api/me/works", {"title": "과제 작품", "description": "d", "aiTools": ["Claude"], "aiProcess": "p",
                                          "techTags": ["Python"], "assignmentId": aid2})
check("다른 학년 과제 연결 불가", s == 400, b)
s, b = co.json("POST", "/api/me/works", {"title": "과제 작품", "description": "d", "aiTools": ["Claude"], "aiProcess": "p",
                                          "techTags": ["Python"], "assignmentId": aid})
check("과제 연결 작품 생성", s == 200, b)
hw = b["id"]
co.upload(hw, "cover", "c.png", PNG)
co.json("POST", f"/api/me/works/{hw}/submit")
s, b = teacher.json("GET", f"/api/admin/assignments/{aid}")
check("제출 현황에 작품", s == 200 and any(w["id"] == hw for w in b["works"]), b)
missing = [m["code"] for m in b["missing"]]
check("미제출 학생 목록 (재학 1학년만)", "2026-03" not in missing and "2026-01" in missing and "2023-01" not in missing, b["missing"])
s, b = teacher.json("DELETE", f"/api/admin/assignments/{aid}")
check("작품 연결된 과제 삭제 불가", s == 400, b)
s, b = teacher.json("PUT", f"/api/admin/assignments/{aid}", {"title": "AI 챗봇 만들기", "grade": 1, "isOpen": False})
check("과제 마감", s == 200, b)
s, b = co.json("GET", "/api/me/assignments")
check("마감된 과제는 선택지에서 빠짐", all(a["id"] != aid for a in b["assignments"]), b)
s, b = co.json("PUT", f"/api/me/works/{hw}", {"title": "과제 작품 수정", "description": "d", "aiTools": ["Claude"], "aiProcess": "p",
                                               "techTags": ["Python"], "assignmentId": aid})
check("마감 후에도 이미 연결된 과제는 유지", s == 200, b)
teacher.json("POST", f"/api/admin/works/{hw}/review", {"result": "approved", "nameExposureChecked": True})
s, b = anon.json("GET", f"/api/works/{hw}")
check("작품 상세에 과제 표시", b["work"]["assignment"]["title"] == "AI 챗봇 만들기", b["work"].get("assignment"))
s, b = teacher.json("DELETE", f"/api/admin/assignments/{aid2}")
check("빈 과제 삭제", s == 200, b)

print("[3단계: 컬렉션 / 이달의 작품]")
s, b = anon.json("GET", "/api/featured")
check("이달의 작품 없으면 null", s == 200 and b["collection"] is None, b)
s, b = co.json("POST", "/api/admin/collections", {"title": "x"})
check("학생은 컬렉션 생성 불가", s == 403, b)
s, b = teacher.json("POST", "/api/admin/collections", {"title": "12월 이달의 작품", "kind": "monthly", "description": "선생님 추천"})
check("이달의 작품 컬렉션 생성", s == 200, b)
cid = b["id"]
s, b = teacher.json("PUT", f"/api/admin/collections/{cid}/items", {"workIds": [hw, wid]})
check("미승인 작품은 담기 불가", s == 400, b)
s, b = teacher.json("PUT", f"/api/admin/collections/{cid}/items", {"workIds": [hw, team]})
check("작품 담기", s == 200, b)
s, b = anon.json("GET", f"/api/collections/{cid}")
txt = json.dumps(b, ensure_ascii=False)
check("공개 컬렉션 순서·마스킹", s == 200 and [w["id"] for w in b["works"]] == [hw, team] and "박서연" not in txt, txt[:300])
check("전시용 요약 포함", "summary" in b["works"][0], b["works"][0])
s, b = anon.json("GET", "/api/featured")
check("첫 화면 이달의 작품", b["collection"]["id"] == cid and len(b["works"]) == 2, b)
s, b = teacher.json("PUT", f"/api/admin/collections/{cid}/items", {"workIds": [team, hw]})
s, b = anon.json("GET", f"/api/collections/{cid}")
check("순서 변경 반영", [w["id"] for w in b["works"]] == [team, hw], b)
teacher.json("POST", f"/api/admin/works/{hw}/unpublish", {"reason": "확인 필요"})
s, b = anon.json("GET", f"/api/collections/{cid}")
check("공개 중단된 작품은 전시에서 자동 제외", [w["id"] for w in b["works"]] == [team], b)
s, b = teacher.json("GET", f"/api/admin/collections/{cid}")
check("관리 화면에는 중단 작품도 표시", any(w["id"] == hw and w["status"] == "rejected" for w in b["works"]), b)
s, b = teacher.json("POST", "/api/admin/collections", {"title": "2026 축제 전시", "kind": "festival", "isPublic": False, "slideSeconds": 8})
fid = b["id"]
teacher.json("PUT", f"/api/admin/collections/{fid}/items", {"workIds": [team]})
s, b = anon.json("GET", f"/api/collections/{fid}")
check("비공개 컬렉션은 방문자에게 404", s == 404, b)
s, b = teacher.json("GET", f"/api/collections/{fid}")
check("비공개 컬렉션도 교사는 전시 가능", s == 200 and b["collection"]["slideSeconds"] == 8, b)
check("교사 화면의 전시·인쇄 데이터도 이름 가림", all("○" in w["author"] for w in b["works"]), b)
s, b = anon.json("GET", "/api/collections")
check("공개 목록에 비공개 제외", all(c["id"] != fid for c in b["collections"]), b)

print("[교사 대신 등록]")
gid = by["s2023001"]["id"]
s, b = co.json("GET", f"/api/admin/students/{gid}/work-options")
check("학생은 대신 등록 불가", s == 403, b)
s, b = teacher.json("GET", f"/api/admin/students/{gid}/work-options")
check("졸업생 재학 학년도 목록", [y["schoolYear"] for y in b["years"]] == [2025, 2024, 2023] and b["student"]["name"] == "남궁민수", b)
fields = {"title": "졸업생 지난 작품", "description": "교사가 대신 올림", "aiTools": ["ChatGPT"], "aiProcess": "과정", "techTags": ["Python"]}
s, b = teacher.json("POST", f"/api/admin/students/{gid}/works", {**fields, "schoolYear": 2026})
check("재학하지 않은 학년도 거부", s == 400, b)
s, b = teacher.json("POST", f"/api/admin/students/{gid}/works", {**fields, "schoolYear": 2024, "coauthorCodes": ["2026-03"]})
check("졸업생 이름으로 대신 등록", s == 200, b)
tw = b["id"]
s, b = teacher.json("POST", f"/api/admin/works/{tw}/publish", {"nameExposureChecked": True})
check("대표 이미지 없으면 공개 불가", s == 400 and "대표 이미지" in b.get("error", ""), b)
s, b = teacher.upload(tw, "cover", "c.png", PNG, base="/api/admin/works")
check("교사 파일 업로드", s == 200, b)
s, b = teacher.json("POST", f"/api/admin/works/{tw}/publish", {})
check("실명 확인 체크 없으면 공개 불가", s == 400, b)
s, b = teacher.json("POST", f"/api/admin/works/{tw}/publish", {"nameExposureChecked": True})
check("교사가 바로 공개", s == 200, b)
s, b = anon.json("GET", f"/api/works/{tw}")
w = b.get("work", {})
check("공개 화면: 2024학년도 2학년·이름 가림·등록 교사 숨김",
      s == 200 and w["grade"] == 2 and w["schoolYear"] == 2024 and "남궁민수" not in json.dumps(w, ensure_ascii=False) and w["createdByTeacher"] is None, w)
s, b = teacher.json("GET", f"/api/works/{tw}")
check("교사에게 등록 교사 표시", b["work"]["createdByTeacher"] == "박선생" and b["work"]["canStaffEdit"], b["work"].get("createdByTeacher"))
s, b = grad.json("GET", "/api/me/works")
check("졸업생 내 작품에 표시", any(x["id"] == tw for x in b["works"]), b)
s, b = co.json("GET", "/api/me/works")
check("공동 제작자 내 작품에 표시", any(x["id"] == tw for x in b["works"]), b)
s, b = teacher.json("PUT", f"/api/admin/works/{tw}", {**fields, "title": "제목 수정", "demoUrl": "https://example.com"})
s2, b2 = anon.json("GET", f"/api/works/{tw}")
check("교사 수정은 재승인 없이 유지", s == 200 and b2["work"]["status"] == "approved" and b2["work"]["title"] == "제목 수정", b2)
s, b = teacher.json("GET", "/api/admin/lookup/2023-01")
check("교사용 학생코드 확인은 실명·상태", s == 200 and "남궁민수" in b["name"] and "졸업" in b["name"], b)

print("[4단계: 일괄 승인]")
bulk = []
for i in range(3):
    s, b = co.json("POST", "/api/me/works", {"title": f"일괄 {i}", "description": "d", "aiTools": ["Claude"], "aiProcess": "p", "techTags": ["HTML/CSS"]})
    co.upload(b["id"], "cover", "c.png", PNG)
    co.json("POST", f"/api/me/works/{b['id']}/submit")
    bulk.append(b["id"])
s, b = teacher.json("POST", "/api/admin/works/bulk-review", {"workIds": bulk[:2], "result": "approved"})
check("일괄 승인은 실명 확인 필수", s == 400, b)
s, b = teacher.json("POST", "/api/admin/works/bulk-review", {"workIds": bulk[:2] + [tw], "result": "approved", "nameExposureChecked": True})
check("일괄 승인 (공개 작품은 건너뜀)", s == 200 and b["done"] == 2 and b["skipped"] == 1, b)
s, b = teacher.json("POST", "/api/admin/works/bulk-review", {"workIds": [bulk[2]], "result": "rejected"})
check("일괄 반려는 사유 필수", s == 400, b)
s, b = teacher.json("POST", "/api/admin/works/bulk-review", {"workIds": [bulk[2]], "result": "rejected", "reason": "이미지 확인"})
check("일괄 반려", s == 200 and b["done"] == 1, b)
s, b = co.json("POST", "/api/admin/works/bulk-review", {"workIds": [bulk[2]], "result": "approved", "nameExposureChecked": True})
check("학생은 일괄 승인 불가", s == 403, b)

print("[4단계: 내려받기 / 백업]")
def get_zip(client, path):
    st, body, headers = client.req("GET", path)
    if st != 200:
        return st, None, headers
    return st, zipfile.ZipFile(io.BytesIO(body)), headers
s, z, h = get_zip(teacher, f"/api/admin/export/students/{gid}")
names = z.namelist() if z else []
check("학생 작품 zip", s == 200 and z.testzip() is None and any(n.endswith("작품정보.txt") for n in names) and any("대표이미지_" in n for n in names), names)
info = z.read([n for n in names if n.endswith("작품정보.txt")][0]).decode("utf-8-sig") if z else ""
check("작품정보에 실명·학년도", "남궁민수" in info and "2024학년도 2학년" in info, info[:200])
check("zip 파일 이름 (한글)", "filename*=UTF-8''" in h.get("content-disposition", ""), h.get("content-disposition"))
png_name = [n for n in names if "대표이미지_" in n][0]
check("zip 안 파일 원본과 동일", z.read(png_name) == PNG)
s, z, h = get_zip(teacher, "/api/admin/export/cohorts/2026")
check("기수 zip (학생별 폴더)", s == 200 and z.testzip() is None and any(n.startswith("2026-03_박서연/") for n in z.namelist()), z.namelist()[:5] if z else s)
s, z, h = get_zip(anon, "/api/admin/export/cohorts/2026")
check("방문자는 기수 zip 불가", s in (401, 403))
s, z, h = get_zip(grad, "/api/me/export")
check("졸업생 내 작품 zip", s == 200 and z.testzip() is None and len([n for n in z.namelist() if n.endswith("작품정보.txt")]) >= 1, s)
s, z, h = get_zip(co, f"/api/admin/export/students/{gid}")
check("학생은 다른 학생 zip 불가", s == 403)
st, body, h = teacher.req("GET", "/api/admin/export/works.csv")
csv_text = body.decode("utf-8-sig")
check("작품 목록 CSV", st == 200 and csv_text.startswith("번호,제목") and "남궁민수" in csv_text, csv_text[:100])
s, z, h = get_zip(teacher, "/api/admin/backup")
check("백업은 최고 관리자만", s == 403)
s, b = admin.json("GET", "/api/admin/backup/info")
check("백업 크기 미리 보기", s == 200 and b["files"] > 0, b)
s, z, h = get_zip(admin, "/api/admin/backup")
names = z.namelist() if z else []
users = json.loads(z.read("data/users.json")) if z else []
check("전체 백업 zip", s == 200 and z.testzip() is None and "data/works.json" in names and any(n.startswith("files/works/") for n in names), names[:8])
check("백업에 비밀번호 해시 없음", users and all("password_hash" not in u for u in users), users[:1])
s, z, h = get_zip(admin, "/api/admin/backup?files=0")
check("DB만 백업", s == 200 and not any(n.startswith("files/") for n in z.namelist()))

print("[4단계: 통계]")
s, b = teacher.json("GET", "/api/admin/stats")
check("통계", s == 200 and b["totals"]["approved"] >= 2 and len(b["byGrade"]) == 3 and len(b["timeline"]) == 12, {k: b.get(k) for k in ("totals", "byGrade")})
check("AI 도구 순위", any(t["label"] == "Claude" for t in b["aiTools"]), b["aiTools"])
check("참여율·과제", b["participation"]["enrolled"] >= 1 and isinstance(b["assignments"], list), b["participation"])
s, b = teacher.json("GET", "/api/admin/stats?year=all")
check("전체 기간 통계", s == 200 and b["year"] == "all" and any(t["label"] == "2024" for t in b["timeline"]), b["timeline"])
s, b = co.json("GET", "/api/admin/stats")
check("학생은 통계 불가", s == 403)

print()
print("실패 0건 🎉" if failures == 0 else f"실패 {failures}건")
sys.exit(1 if failures else 0)
