import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // `npm run dev:web` 사용 시 API는 wrangler dev(8787)로 전달
    proxy: { "/api": "http://127.0.0.1:8787" },
  },
});
