'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'public', 'staff-android');

function copyFile(src, dest) {
  if (!fs.existsSync(src)) {
    throw new Error(`Required Android asset missing: ${src}`);
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

// 1. Genuine CWP logo & icons
copyFile(path.join(ROOT, 'cwp-logo.png'), path.join(OUT, 'cwp-logo.png'));
const iconsSrc = path.join(ROOT, 'icons');
if (fs.existsSync(iconsSrc)) {
  for (const name of fs.readdirSync(iconsSrc)) {
    const full = path.join(iconsSrc, name);
    if (fs.statSync(full).isFile()) {
      copyFile(full, path.join(OUT, 'icons', name));
    }
  }
}

// 2. Material Symbols Outlined icon font (local offline bundle — fixes literal "visibility"/"login" text)
const fontFile = 'material-symbols-outlined.woff2';
copyFile(path.join(ROOT, 'public', 'fonts', fontFile), path.join(OUT, 'fonts', fontFile));

// 3. Rewrite absolute /fonts/ & /icons/ references in generated Android CSS and index.html
const assetsDir = path.join(OUT, 'assets');
if (fs.existsSync(assetsDir)) {
  for (const f of fs.readdirSync(assetsDir)) {
    if (!f.endsWith('.css')) continue;
    const p = path.join(assetsDir, f);
    const css = fs.readFileSync(p, 'utf8');
    const updated = css.replace(/url\((['"]?)\/fonts\//g, 'url($1../fonts/');
    if (updated !== css) fs.writeFileSync(p, updated, 'utf8');
  }
}

const indexPath = path.join(OUT, 'index.html');
if (fs.existsSync(indexPath)) {
  let html = fs.readFileSync(indexPath, 'utf8');
  html = html
    .replace(/href="\/icons\//g, 'href="./icons/')
    .replace(/href="\/fonts\//g, 'href="./fonts/')
    .replace(/href="\/staff\/manifest\.json"/g, 'href="./manifest.json"');
  fs.writeFileSync(indexPath, html, 'utf8');
}

console.log('Copied CWP logo, icons, and Material Symbols font into public/staff-android/ and rewrote relative asset URLs.');
