// Cloudflare 첫 배포 · 업데이트 배포 스크립트 (Windows / Mac / Linux 공통)
// 사용법: (처음 한 번 `npx wrangler login`) 후  npm run deploy
// - D1 데이터베이스와 R2 버킷이 없으면 만들고, wrangler.jsonc 의 database_id 를 채웁니다.
// - DB 마이그레이션 적용 → 빌드 → 배포
// - 최초 관리자 생성용 SETUP_TOKEN 이 없으면 새로 만들어 한 번만 보여 줍니다.
import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);

const DB_NAME = "ai-portfolio";
const BUCKET = "ai-portfolio-files";
const WORKER = "ai-portfolio";
const ZERO_ID = "00000000-0000-0000-0000-000000000000";
const CONFIG = "wrangler.jsonc";

/** 화면에 출력하면서 실행 */
const run = (cmd) => execSync(cmd, { stdio: "inherit" });
/** 결과를 받아 오기 (실패하면 null) */
const capture = (cmd, input) => {
  try {
    return execSync(cmd, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });
  } catch {
    return null;
  }
};
const step = (msg) => console.log(`\n▶ ${msg}`);

function findDbId() {
  const out = capture("npx wrangler d1 list --json");
  if (!out) return null;
  try {
    const json = JSON.parse(out.slice(out.indexOf("[")));
    return json.find((d) => d.name === DB_NAME)?.uuid ?? null;
  } catch {
    return null;
  }
}

try {
  step("Cloudflare 계정 확인");
  run("npx wrangler whoami");

  let config = readFileSync(CONFIG, "utf8");
  if (config.includes(ZERO_ID)) {
    step(`D1 데이터베이스 준비 (${DB_NAME})`);
    let id = findDbId();
    if (!id) {
      run(`npx wrangler d1 create ${DB_NAME}`);
      id = findDbId();
    }
    if (!id) throw new Error("D1 데이터베이스 ID를 찾지 못했습니다.");
    config = config.replace(ZERO_ID, id);
    writeFileSync(CONFIG, config);
    console.log(`  database_id = ${id} (wrangler.jsonc 에 저장됨 — 커밋해 두세요)`);
  }

  step(`R2 버킷 준비 (${BUCKET})`);
  const buckets = capture("npx wrangler r2 bucket list") ?? "";
  if (!buckets.includes(BUCKET)) run(`npx wrangler r2 bucket create ${BUCKET}`);
  else console.log("  이미 있음");

  step("DB 마이그레이션");
  run(`npx wrangler d1 migrations apply ${DB_NAME} --remote`);

  step("빌드 · 배포");
  run("npm run build");
  run("npx wrangler deploy");

  const secrets = capture(`npx wrangler secret list --name ${WORKER}`) ?? "";
  if (!secrets.includes("SETUP_TOKEN")) {
    step("최초 관리자용 SETUP_TOKEN 설정");
    const token = randomBytes(24).toString("base64url");
    execSync(`npx wrangler secret put SETUP_TOKEN --name ${WORKER}`, { input: token, stdio: ["pipe", "inherit", "inherit"] });
    console.log("\n============================================================");
    console.log(" 최초 관리자 만들기: 배포된 주소 뒤에 /setup 을 붙여 접속하고");
    console.log(" 아래 토큰을 입력하세요. (이 화면에서만 볼 수 있습니다)");
    console.log(`\n   ${token}\n`);
    console.log(" 관리자를 만든 뒤에는 /setup 이 자동으로 막힙니다.");
    console.log("============================================================");
  }
  console.log("\n✅ 완료");
} catch (e) {
  console.error(`\n❌ 중단: ${e.message.split("\n")[0]}`);
  console.error("   위쪽 메시지를 확인하세요. 문제를 고친 뒤 다시 실행하면 이어서 진행됩니다.");
  process.exit(1);
}
