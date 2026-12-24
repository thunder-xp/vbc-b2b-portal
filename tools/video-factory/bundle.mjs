import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import { transform } from 'lightningcss';
import { repo, dir, cache, file, assets } from './core.mjs';

// Compile real components outside Next. Only the demo bundle has fixture adapters.
export async function bundle() {
  await assets();
  const sheets = new Map();
  const plugin = {
    name: 'offline',
    setup(b) {
      b.onResolve({ filter: /^@supabase\// }, () => ({ path: 'actions', namespace: 'adapter' }));
      b.onResolve(
        {
          filter:
            /^(next\/(navigation|image|link|headers|cache|dynamic)|node:crypto|server-only|client-only)$/,
        },
        (a) => ({ path: a.path, namespace: 'adapter' }),
      );
      b.onResolve({ filter: /(^|\/)(actions|server)(\/|$)|\/request-diagnostics$/ }, (a) =>
        a.importer.includes('node_modules') ? null : { path: 'actions', namespace: 'adapter' },
      );
      b.onLoad({ filter: /.*/, namespace: 'adapter' }, (a) => {
        const code =
          {
            'node:crypto':
              'export const createHash=()=>{throw Error("Offline")};export const randomUUID=()=>crypto.randomUUID()',
            'next/link':
              'export const useLinkStatus=()=>({pending:false});export default function Link({prefetch,scroll,replace,legacyBehavior,passHref,...props}){return <a {...props}/>}',
            'next/image':
              'export default function Image({priority,fill,unoptimized,loader,placeholder,blurDataURL,quality,style,...p}){return <img {...p} loading="eager" style={fill?{position:"absolute",inset:0,width:"100%",height:"100%",...style}:style}/>}',
            'next/navigation':
              'export const useRouter=()=>window.demo.router,usePathname=()=>location.pathname,useSearchParams=()=>new URLSearchParams(location.search),useParams=()=>({}),redirect=url=>location.assign(url),notFound=()=>{throw Error("Not found")};',
            'next/headers':
              'export const cookies=async()=>({get(){},has(){return false}}),headers=async()=>new Headers()',
            'next/dynamic': 'import {lazy} from "react";export default fn=>lazy(fn)',
            actions:
              'module.exports = Object.create(new Proxy({}, {get(_,key){if(typeof key!=="string"||key==="__esModule"||key==="then")return;return (...args)=>key==="maibConfigurationSummary"?window.demo.action(key):Promise.resolve(window.demo.action(key,...args))}}))',
          }[a.path] || 'export {}';
        return { loader: 'jsx', contents: code, resolveDir: dir };
      });
      b.onLoad({ filter: /\.css$/ }, (a) => {
        const mod = a.path.endsWith('.module.css'),
          s = transform({
            filename: path.relative(repo, a.path).replaceAll('\\', '/'),
            code: fs.readFileSync(a.path),
            cssModules: mod ? { pattern: 'v_[hash]_[local]' } : false,
          });
        sheets.set(a.path, s.code.toString());
        return {
          loader: 'js',
          contents:
            'export default ' +
            JSON.stringify(Object.fromEntries(Object.entries(s.exports || {}).map(([k, v]) => [k, v.name]))),
        };
      });
    },
  };
  const cssfile = path.join(repo, 'app/globals.css');
  const css = await postcss([tailwind({ base: repo, optimize: true })]).process(
    fs
      .readFileSync(cssfile, 'utf8')
      .replace(
        '@import "tailwindcss";',
        '@import "tailwindcss" source(none);\n@source "./(partner)";\n@source "../src/modules";',
      ),
    { from: cssfile },
  );
  const result = await build({
    entryPoints: [path.join(dir, 'demo.jsx')],
    bundle: true,
    jsx: 'automatic',
    platform: 'browser',
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    tsconfig: path.join(repo, 'tsconfig.json'),
    plugins: [plugin],
    outfile: path.join(cache, 'app.bundle'),
    metafile: true,
    logLevel: 'silent',
  });
  const bad = Object.keys(result.metafile.inputs).filter((k) =>
    /supabase-js|postgres\/src|\/repositories\/|\.env$/.test(k),
  );
  if (bad.length) throw Error('Non-demo import ' + bad[0]);
  file(path.join(cache, 'app.css'), css.css + '\n' + [...sheets.values()].join('\n'));
}
