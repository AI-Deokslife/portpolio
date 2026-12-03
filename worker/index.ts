import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "./env";
import { csrfMiddleware, sessionMiddleware } from "./auth";
import { authRoutes } from "./routes/auth";
import { publicRoutes } from "./routes/public";
import { meRoutes } from "./routes/me";
import { adminRoutes } from "./routes/admin";
import { archiveRoutes } from "./routes/archive";
import { collectionRoutes } from "./routes/collections";
import { assignmentRoutes } from "./routes/assignments";
import { staffWorkRoutes } from "./routes/staffWorks";
import { exportRoutes } from "./routes/exports";
import { statsRoutes } from "./routes/stats";

const app = new Hono<AppEnv>();

const api = new Hono<AppEnv>();
api.use("*", async (c, next) => {
  await next();
  if (!c.res.headers.has("cache-control")) c.res.headers.set("cache-control", "no-store");
});
api.use("*", csrfMiddleware);
api.use("*", sessionMiddleware);
api.route("/auth", authRoutes);
api.route("/", collectionRoutes);
api.route("/", assignmentRoutes);
api.route("/", exportRoutes);
api.route("/", statsRoutes);
api.route("/me", meRoutes);
api.route("/admin", staffWorkRoutes);
api.route("/admin", adminRoutes);
api.route("/", publicRoutes);
api.route("/", archiveRoutes);
api.all("*", (c) => c.json({ error: "없는 주소입니다." }, 404));

app.route("/api", api);

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    if (err.res) return err.res;
    return c.json({ error: err.message }, err.status);
  }
  console.error(err);
  return c.json({ error: "서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요." }, 500);
});

// /api 외의 주소는 정적 화면(React)
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
