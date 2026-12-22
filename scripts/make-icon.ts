// Writes assets/icon.png (512 px) from the app's icon drawing (electron/app-icon.ts), for the
// packaged app (electron-builder makes the .exe's icon from it). Run: npm run icon.
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { appIcon } from '../electron/app-icon';

void app.whenReady().then(() => {
  const out = path.resolve('assets', 'icon.png');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, appIcon(512).toPNG());
  console.log(`Wrote ${out}`);
  app.quit();
});
