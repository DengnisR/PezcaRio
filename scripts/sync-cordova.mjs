import fs from 'fs';
import path from 'path';

const rootDir = process.cwd();
const distDir = path.join(rootDir, 'dist');
const wwwDir = path.join(rootDir, 'www');

if (!fs.existsSync(distDir)) {
  console.error('Error: no existe la carpeta dist/. Ejecuta primero el build de Vite.');
  process.exit(1);
}

if (fs.existsSync(wwwDir)) {
  fs.rmSync(wwwDir, {recursive: true, force: true});
}

fs.cpSync(distDir, wwwDir, {recursive: true, force: true});

// Remove browser preview cordova.js stub and PWA service worker files for native Cordova
for (const entry of fs.readdirSync(wwwDir)) {
  if (
    entry === 'cordova.js' ||
    entry === 'sw.js' ||
    entry === 'registerSW.js' ||
    entry === 'manifest.webmanifest' ||
    entry.startsWith('workbox-')
  ) {
    fs.rmSync(path.join(wwwDir, entry), {force: true});
  }
}

console.log('Sincronización completada: dist/ -> www/');
