# 학과 AI 작품 아카이브

학생들이 재학 중 생성형 AI로 만든 작품을 교사 승인을 거쳐 보관·전시하는 학과 전용 사이트입니다.
설계 내용은 [`docs/design.md`](docs/design.md)에 있습니다.

- **화면**: React + Vite → Cloudflare Workers 정적 자산
- **API**: Hono on Cloudflare Workers (`worker/`)
- **DB**: Cloudflare D1 (`migrations/`)
- **파일**: Cloudflare R2 (비공개 버킷, 모든 파일은 Worker가 권한 확인 후 전달)

## 1단계에서 되는 것

- 로그인, 첫 로그인·초기화 후 비밀번호 변경 강제, 10회 실패 시 15분 잠금
- 최고 관리자 / 교사 / 학생 권한
- 학생 일괄 등록 (엑셀 복사 붙여넣기 또는 CSV), 임시 비밀번호 발급, 교사의 비밀번호 초기화
- 입학년도로 학년·졸업 자동 계산 (유급·휴학은 "기준 입학년도"나 상태로 조정)
- 작품 등록 → 승인 요청 → 교사 승인(실명 노출 확인 필수)/반려(사유 필수) → 공개
- 승인된 작품의 링크·파일을 바꾸면 자동으로 재승인 대기
- 외부 방문자에게는 `김○○ (2025-07)` 형태로만 표시 (서버에서 마스킹)
- 원본 다운로드는 제작 학생과 교사만, 그 외는 보기만 가능
- 졸업생은 로그인해서 본인 작품 보기·다운로드만 가능
- 파일: 이미지·mp4/webm·zip, 20MB 이하, 확장자와 실제 파일 내용 확인

## 처음 배포하기

Cloudflare 계정에 로그인되어 있어야 합니다 (`npx wrangler login`).

```bash
npm install

# 1) D1 데이터베이스 만들기 → 출력된 database_id를 wrangler.jsonc에 붙여넣기
npx wrangler d1 create ai-portfolio

# 2) R2 버킷 만들기 (공개 접근은 켜지 마세요)
npx wrangler r2 bucket create ai-portfolio-files

# 3) 테이블 만들기
npm run db:migrate:remote

# 4) 최초 관리자 생성용 비밀 값 설정 (아무도 모르는 긴 문자열)
npx wrangler secret put SETUP_TOKEN

# 5) 배포
npm run deploy
```

배포 후 `https://<사이트 주소>/setup` 에 접속해 SETUP_TOKEN을 입력하고 최고 관리자 계정을 만듭니다.
이 화면은 최고 관리자가 한 명이라도 생기면 더 이상 동작하지 않습니다.

그다음 순서:

1. **교사 관리**에서 다른 선생님 계정을 만듭니다. 전근에 대비해 **최고 관리자를 2명 이상** 두세요.
2. **학생 관리 → 일괄 등록**에 엑셀에서 `로그인ID, 이름, 입학년도, 번호` 열을 복사해 붙여넣습니다.
3. 화면에 나온 임시 비밀번호를 학생들에게 나눠 줍니다. (닫으면 다시 볼 수 없으니 "전체 복사"로 보관하세요.)

## 로컬에서 실행하기

```bash
echo 'SETUP_TOKEN="local-setup-token"' > .dev.vars
npm run db:migrate:local
npm run dev            # http://127.0.0.1:8787
```

화면만 고칠 때는 `npx wrangler dev`를 켜 둔 상태에서 `npm run dev:web`(Vite, 자동 새로고침)을 쓰면 편합니다.

## 테스트

```bash
npm test                          # 단위 테스트 (마스킹, 학년 계산, 파일 검사 등)
npm run typecheck
python3 scripts/smoke-test.py     # 빈 로컬 DB + npm run dev 상태에서 API 전체 흐름 점검
```

## 운영 메모

- **새 학년도**: 따로 할 일 없음. 3월 1일(설정에서 변경 가능)에 학년이 자동으로 올라가고 3학년은 졸업 처리됩니다.
- **유급·휴학**: 학생 관리 → 수정 → "기준 입학년도"를 1년 늦추거나 상태를 "휴학"으로.
- **비밀번호 분실**: 학생 관리 → 비번 초기화. 교사 비밀번호는 최고 관리자가 초기화.
- **선생님 전근**: 교사 관리 → 사용 중지. 그 선생님의 승인 기록은 그대로 남습니다.
- **도메인·Cloudflare 계정**은 개인이 아닌 학과/학교 명의로 관리하는 것을 권장합니다.

## 다음 단계 (docs/design.md 참고)

- 2단계: 기수관, 학생 개인 페이지와 학년별 타임라인, 반 관리, 공동 제작자
- 3단계: 축제 전시 모드(슬라이드쇼 + QR), 전시 컬렉션, 이달의 작품
- 4단계: 일괄 승인, 졸업생 작품 일괄 다운로드, 백업/내보내기, 통계
