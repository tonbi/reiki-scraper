const fs = require('fs');
const path = require('path');

const PAGES_DIR = path.join(__dirname, 'output', 'pages');

// output/pages/ 内の全PDFを取得（除外対象を除く）
const allFiles = fs.readdirSync(PAGES_DIR).filter(f => {
  if (!f.endsWith('.pdf')) return false;
  if (f === '000_title.pdf') return false;
  if (f === '001_toc.pdf') return false;
  if (f.includes('_batch_')) return false;
  return true;
});

console.log(`対象ファイル数: ${allFiles.length}`);

// k103RG番号でグループ化
// ファイル名例: 00002_https___www_city_fukuchiyama_lg_jp_reiki_reiki_honbun_k103RG00000001_html.pdf
const groups = new Map();

for (const filename of allFiles) {
  // k103RG以降を抽出（k103RGXXXXXXXXの部分）
  const match = filename.match(/(k103RG\d+_html)/);
  if (!match) {
    console.warn(`k103RG番号が見つかりません: ${filename}`);
    continue;
  }
  const key = match[1];
  if (!groups.has(key)) {
    groups.set(key, []);
  }
  groups.get(key).push(filename);
}

console.log(`ユニークなk103RG番号数: ${groups.size}`);

// 各グループで最小連番を残し、他を削除対象にする
const toDelete = [];
const toKeep = [];

for (const [key, files] of groups) {
  // 連番（先頭の数字部分）でソート
  files.sort((a, b) => {
    const numA = parseInt(a.split('_')[0], 10);
    const numB = parseInt(b.split('_')[0], 10);
    return numA - numB;
  });
  // 最小連番（先頭）を残す
  toKeep.push(files[0]);
  // 残りは削除
  for (let i = 1; i < files.length; i++) {
    toDelete.push(files[i]);
  }
}

console.log(`\n削除します: ${toDelete.length}件`);
console.log(`残します: ${toKeep.length}件`);
console.log('削除を実行中...');

// 削除実行
for (const filename of toDelete) {
  fs.unlinkSync(path.join(PAGES_DIR, filename));
}

console.log('削除完了。');

// 残ったファイルを連番順にソート
toKeep.sort((a, b) => {
  const numA = parseInt(a.split('_')[0], 10);
  const numB = parseInt(b.split('_')[0], 10);
  return numA - numB;
});

console.log('\n連番を振り直し中...');

// 一時リネーム用のマップ（衝突を避けるため2段階リネーム）
const tempSuffix = '__TEMP__';

// ステップ1: 全ファイルを一時名にリネーム
for (const filename of toKeep) {
  const oldPath = path.join(PAGES_DIR, filename);
  const tempPath = path.join(PAGES_DIR, filename + tempSuffix);
  fs.renameSync(oldPath, tempPath);
}

// ステップ2: 連番を振り直して正式名にリネーム
let counter = 2; // 00002 から開始
for (const filename of toKeep) {
  const tempPath = path.join(PAGES_DIR, filename + tempSuffix);

  // URLエンコード部分を抽出（連番以降のアンダースコアから始まる部分）
  // 例: 00002_https___www_..._k103RG00000001_html.pdf
  //  → https___www_..._k103RG00000001_html.pdf
  const underscoreIdx = filename.indexOf('_');
  const urlPart = filename.substring(underscoreIdx + 1); // 拡張子含む

  const newSeq = String(counter).padStart(5, '0');
  const newFilename = `${newSeq}_${urlPart}`;
  const newPath = path.join(PAGES_DIR, newFilename);

  fs.renameSync(tempPath, newPath);
  counter++;
}

// 最終ファイル数確認
const finalFiles = fs.readdirSync(PAGES_DIR).filter(f => f.endsWith('.pdf'));
console.log(`\n完了！残ったファイル数: ${finalFiles.length}件`);
console.log(`  (000_title.pdf + 001_toc.pdf + 条例${toKeep.length}件 = ${2 + toKeep.length}件)`);
