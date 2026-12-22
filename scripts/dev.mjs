// Development: Vite on a random free port, the main process bundled (and rebuilt on change),
// then Electron started with VITE_DEV_SERVER_URL pointing at that port.
import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import electronPath from 'electron';
import { buildElectron } from './electron-bundle.mjs';

const server = await createServer();
await server.listen();
const { port } = server.httpServer.address();
const url = `http://127.0.0.1:${port}`;
console.log(`\n  Vite dev server: ${url}\n`);

let child = null;
let restarting = false;

function startElectron() {
  child = spawn(electronPath, ['.'], { stdio: 'inherit', env: { ...process.env, VITE_DEV_SERVER_URL: url } });
  child.on('close', async (code) => {
    if (restarting) return;
    await ctx.dispose();
    await server.close();
    process.exit(code ?? 0);
  });
}

// Main process or preload changed: restart Electron (the renderer hot-reloads by itself).
const ctx = await buildElectron({
  watch: true,
  onRebuild: () => {
    if (!child) return;
    restarting = true;
    child.once('close', () => {
      restarting = false;
      startElectron();
    });
    child.kill();
  },
});

startElectron();
