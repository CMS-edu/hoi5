import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  base: './',
  // 개발 중: npm run dev:server(포트 3000)와 함께 실행하면 멀티플레이 연결
  server: { proxy: { '/ws': { target: 'ws://localhost:3000', ws: true } } },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
      },
    },
  },
});
