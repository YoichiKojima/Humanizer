// Bundles the Electron main process and preload (electron/*.ts) into dist-electron/*.cjs.
import { build, context } from 'esbuild';

const options = {
  entryPoints: { main: 'electron/main.ts', preload: 'electron/preload.ts' },
  outdir: 'dist-electron',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  sourcemap: true,
  logLevel: 'warning',
};

/** Builds once; with `watch`, keeps rebuilding and calls onRebuild after each later build. */
export async function buildElectron({ watch = false, onRebuild } = {}) {
  if (!watch) return build(options);
  let first = true;
  const ctx = await context({
    ...options,
    plugins: [
      {
        name: 'on-rebuild',
        setup(b) {
          b.onEnd((result) => {
            if (first) first = false;
            else if (result.errors.length === 0) onRebuild?.();
          });
        },
      },
    ],
  });
  await ctx.rebuild();
  await ctx.watch();
  return ctx;
}
