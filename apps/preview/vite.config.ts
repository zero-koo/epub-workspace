import { defineConfig } from "vite";
import { localHeaders } from "./headers.js";

export default defineConfig({
  build: {
    modulePreload: false,
    rolldownOptions: {
      input: "src/preview.ts",
      output: { format: "iife", entryFileNames: "preview.js" },
    },
  },
  preview: {
    port: 5174,
    strictPort: true,
    headers: localHeaders({
      editor: "http://localhost:*",
      // 개발용 저장소. 운영의 것은 vercel.ts 에 있다.
      assets: "https://nwwbmfuleprtrcb1.private.blob.vercel-storage.com",
    }),
  },
});
