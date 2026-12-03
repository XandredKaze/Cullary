// Copia l'interfaccia dell'app per PC (../app) in www/ e aggiunge mobile.js, che sostituisce le parti di Electron.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

rmSync('www', { recursive: true, force: true });
mkdirSync('www');
for (const f of ['style.css', 'renderer.js', 'pcm-worklet.js', 'icon.png']) cpSync(`../app/${f}`, `www/${f}`);
cpSync('mobile.js', 'www/mobile.js');
cpSync('node_modules/@capacitor/core/dist/capacitor.js', 'www/capacitor.js');
let html = readFileSync('../app/index.html', 'utf8')
  .replace('<html lang="it"', '<html lang="it" class="mobile"')
  // Capacitor inserisce il suo script "ponte" direttamente nella pagina
  .replace("default-src 'self';", "default-src 'self'; script-src 'self' 'unsafe-inline';")
  .replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">')
  .replace('<script src="renderer.js">', '<script src="capacitor.js"></script>\n<script src="mobile.js"></script>\n<script src="renderer.js">');
if (!html.includes('mobile.js')) throw new Error('index.html è cambiato: aggiorna build.mjs');
writeFileSync('www/index.html', html);
console.log('www pronta');
