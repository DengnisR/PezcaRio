import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      // Ensures sql-wasm.wasm is available in public/ for dev & dist/ for production/Cordova
      {
        name: 'copy-sqljs-wasm',
        buildStart(): void {
          const srcWasm = path.resolve(__dirname, 'node_modules/sql.js/dist/sql-wasm.wasm');
          const publicDir = path.resolve(__dirname, 'public');
          const destWasm = path.resolve(publicDir, 'sql-wasm.wasm');
          if (fs.existsSync(srcWasm)) {
            if (!fs.existsSync(publicDir)) {
              fs.mkdirSync(publicDir, {recursive: true});
            }
            if (!fs.existsSync(destWasm)) {
              fs.copyFileSync(srcWasm, destWasm);
            }
          }
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const srcWasm = path.resolve(__dirname, 'node_modules/sql.js/dist/sql-wasm.wasm');
          const distDir = path.resolve(__dirname, 'dist');
          const distWasm = path.resolve(distDir, 'sql-wasm.wasm');
          if (fs.existsSync(srcWasm) && fs.existsSync(distDir)) {
            fs.copyFileSync(srcWasm, distWasm);
          }
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
