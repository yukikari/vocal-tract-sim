// index.html の CSS・JS 参照と import map にバージョン番号を付ける。
// GitHub Pages は 10 分間キャッシュされるため、更新時に古いファイルと新しいファイルが
// 混ざって画面が崩れるのを防ぐ。公開前に `node tools/stamp-version.mjs` を実行する。
import fs from 'node:fs';
import crypto from 'node:crypto';

const root = new URL('../', import.meta.url);
const jsDir = new URL('js/', root);
const files = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js') || f.endsWith('.json')).sort();

const hash = crypto.createHash('sha1');
for (const f of [...files.map((f) => 'js/' + f), 'css/style.css']) {
  hash.update(fs.readFileSync(new URL(f, root)));
}
const v = hash.digest('hex').slice(0, 10);

const imports = Object.fromEntries(
  files.filter((f) => f.endsWith('.js')).map((f) => [`./js/${f}`, `./js/${f}?v=${v}`])
);
const importMap = `<script type="importmap" id="version-map">${JSON.stringify({ imports })}</script>`;

const htmlPath = new URL('index.html', root);
let html = fs.readFileSync(htmlPath, 'utf8');
html = html.replace(/<script type="importmap" id="version-map">.*?<\/script>\n?\s*/s, '');
html = html.replace(/href="\.\/css\/style\.css(\?v=[0-9a-f]+)?"/, `href="./css/style.css?v=${v}"`);
html = html.replace(
  /<script type="module" src="\.\/js\/app\.js(\?v=[0-9a-f]+)?"><\/script>/,
  `${importMap}\n  <script type="module" src="./js/app.js?v=${v}"></script>`
);
fs.writeFileSync(htmlPath, html);
console.log('version', v);
