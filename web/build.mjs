// web/src 의 조각을 한 파일로 합친다.
//   dist/opicjam.html  — 아티팩트로 게시하는 파일 (게시할 때 문서 뼈대가 씌워진다)
//   dist/preview.html  — 같은 내용에 뼈대를 직접 씌운 것. 로컬 브라우저 확인용.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const here = new URL('.', import.meta.url);
const read = (name) => readFileSync(new URL(`src/${name}`, here), 'utf8');
const inScript = (js) => js.replace(/<\/script/gi, '<\\/script');

const page = read('index.html')
  .replace('/*__CSS__*/', () => read('style.css'))
  .replace('/*__CORE__*/', () => inScript(read('core.js')))
  .replace('/*__APP__*/', () => inScript(read('app.js')));

const skeleton = (body) => `<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><style>:root{color-scheme:light;padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui,sans-serif}img{max-width:100%}[hidden]{display:none!important}</style></head><body>${body}</body></html>`;

mkdirSync(new URL('dist/', here), { recursive: true });
writeFileSync(new URL('dist/opicjam.html', here), page);
writeFileSync(new URL('dist/preview.html', here), skeleton(page));
console.log(`dist/opicjam.html ${(page.length / 1024).toFixed(1)} KB`);
