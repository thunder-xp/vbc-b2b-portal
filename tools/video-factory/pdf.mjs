import fs from 'node:fs';
import { build } from 'esbuild';
import { repo, dir, cache, run, file } from './core.mjs';
import path from 'node:path';
import { createRequire } from 'node:module';
export async function makePdf(proposal, dest) {
  const outfile = path.join(cache, 'pdf.bundle');
  if (!fs.existsSync(path.join(dir, 'studio.json')))
    await build({
      entryPoints: [path.join(repo, 'src/modules/estimates/services/proposal-pdf.renderer.ts')],
      platform: 'node',
      bundle: true,
      packages: 'external',
      format: 'cjs',
      outfile,
      plugins: [
        {
          name: 'server',
          setup(b) {
            b.onResolve({ filter: /^server-only$/ }, () => ({ path: 'server', namespace: 'empty' }));
            b.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: '' }));
          },
        },
      ],
    });
  const { renderProposalPdf } = createRequire(import.meta.url)(outfile);
  const { bytes, pageCount } = await renderProposalPdf(proposal);
  if (pageCount !== 1) throw Error('Check document pagination');
  file(path.join(dest, 'proposal.pdf'), Buffer.from(bytes));
  run('pdftoppm', ['-scale-to', '3200', '-singlefile', '-png', 'proposal.pdf', 'pdf'], { cwd: dest });
}
