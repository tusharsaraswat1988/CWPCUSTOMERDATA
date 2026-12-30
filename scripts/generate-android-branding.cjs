'use strict';
const path = require('node:path');
const fs = require('node:fs');
const sharp = require('sharp');

const ROOT = path.resolve(__dirname, '..');
const SOURCE_LOGO = path.join(ROOT, 'icons', 'icon-512x512.png');
const RES_DIR = path.join(ROOT, 'android', 'app', 'src', 'main', 'res');
const BRAND_BG = { r: 14, g: 20, b: 27, alpha: 1 }; // #0E141B

const ICON_DENSITIES = [
  { dir: 'mipmap-mdpi', size: 48, fgSize: 108 },
  { dir: 'mipmap-hdpi', size: 72, fgSize: 162 },
  { dir: 'mipmap-xhdpi', size: 96, fgSize: 216 },
  { dir: 'mipmap-xxhdpi', size: 144, fgSize: 324 },
  { dir: 'mipmap-xxxhdpi', size: 192, fgSize: 432 },
];

const SPLASH_SPECS = [
  { dir: 'drawable', w: 480, h: 800 },
  { dir: 'drawable-port-mdpi', w: 320, h: 480 },
  { dir: 'drawable-port-hdpi', w: 480, h: 800 },
  { dir: 'drawable-port-xhdpi', w: 720, h: 1280 },
  { dir: 'drawable-port-xxhdpi', w: 960, h: 1600 },
  { dir: 'drawable-port-xxxhdpi', w: 1280, h: 1920 },
  { dir: 'drawable-land-mdpi', w: 480, h: 320 },
  { dir: 'drawable-land-hdpi', w: 800, h: 480 },
  { dir: 'drawable-land-xhdpi', w: 1280, h: 720 },
  { dir: 'drawable-land-xxhdpi', w: 1600, h: 960 },
  { dir: 'drawable-land-xxxhdpi', w: 1920, h: 1280 },
];

async function generateLauncherIcons() {
  for (const d of ICON_DENSITIES) {
    const outDir = path.join(RES_DIR, d.dir);
    fs.mkdirSync(outDir, { recursive: true });

    // Legacy square icon with safe padding inside brand dark background
    const innerSize = Math.round(d.size * 0.78);
    const logoBuf = await sharp(SOURCE_LOGO)
      .resize(innerSize, innerSize, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();

    await sharp({ create: { width: d.size, height: d.size, channels: 4, background: BRAND_BG } })
      .composite([{ input: logoBuf, gravity: 'center' }])
      .png()
      .toFile(path.join(outDir, 'ic_launcher.png'));

    // Round icon (circular mask)
    const circleSvg = Buffer.from(
      `<svg width="${d.size}" height="${d.size}"><circle cx="${d.size / 2}" cy="${d.size / 2}" r="${d.size / 2}" fill="#fff"/></svg>`
    );
    await sharp({ create: { width: d.size, height: d.size, channels: 4, background: BRAND_BG } })
      .composite([
        { input: logoBuf, gravity: 'center' },
        { input: circleSvg, blend: 'dest-in' },
      ])
      .png()
      .toFile(path.join(outDir, 'ic_launcher_round.png'));

    // Adaptive foreground (108dp canvas; keep logo strictly inside 66% safe zone)
    const fgInner = Math.round(d.fgSize * 0.56);
    const fgLogo = await sharp(SOURCE_LOGO)
      .resize(fgInner, fgInner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();

    await sharp({
      create: { width: d.fgSize, height: d.fgSize, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .composite([{ input: fgLogo, gravity: 'center' }])
      .png()
      .toFile(path.join(outDir, 'ic_launcher_foreground.png'));
  }
}

async function generateSplashScreens() {
  for (const s of SPLASH_SPECS) {
    const outDir = path.join(RES_DIR, s.dir);
    fs.mkdirSync(outDir, { recursive: true });
    const logoSize = Math.round(Math.min(s.w, s.h) * 0.34);
    const logoBuf = await sharp(SOURCE_LOGO)
      .resize(logoSize, logoSize, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
    await sharp({ create: { width: s.w, height: s.h, channels: 4, background: BRAND_BG } })
      .composite([{ input: logoBuf, gravity: 'center' }])
      .png()
      .toFile(path.join(outDir, 'splash.png'));
  }
}

async function main() {
  if (!fs.existsSync(SOURCE_LOGO)) {
    throw new Error(`Approved CWP source logo not found at ${SOURCE_LOGO}`);
  }
  await generateLauncherIcons();
  await generateSplashScreens();
  console.log('Generated CWP Android launcher icons (5 densities) & splash screens (11 densities) from', SOURCE_LOGO);
}

main().catch((err) => { console.error(err); process.exit(1); });
