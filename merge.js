'use strict';

const fs = require('fs');
const path = require('path');
const { PDFDocument, PDFName } = require('pdf-lib');

const PAGES_DIR = path.join(__dirname, 'output', 'pages');
const FINAL_PDF = path.join(__dirname, 'output', 'reiki_fukuchiyama.pdf');
const BATCH_SIZE = 50;
const CHUNK_SIZE = 512 * 1024 * 1024; // 512MB

/**
 * PDFファイル一覧を結合順に返す
 * 順序: 000_title.pdf → 001_toc.pdf → 残り（_batch_ 除外）をアルファベット順
 */
function getSortedPdfFiles() {
  const allFiles = fs.readdirSync(PAGES_DIR)
    .filter(f => f.endsWith('.pdf') && !f.includes('_batch_'))
    .sort();

  const titleFile = '000_title.pdf';
  const tocFile = '001_toc.pdf';

  const rest = allFiles.filter(f => f !== titleFile && f !== tocFile);

  const ordered = [];
  if (allFiles.includes(titleFile)) ordered.push(titleFile);
  if (allFiles.includes(tocFile)) ordered.push(tocFile);
  ordered.push(...rest);

  return ordered.map(f => path.join(PAGES_DIR, f));
}

/**
 * 複数のPDFパスを1つの PDFDocument に結合して返す
 */
async function mergePdfFiles(filePaths) {
  const merged = await PDFDocument.create();
  for (const filePath of filePaths) {
    const bytes = fs.readFileSync(filePath);
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const pageIndices = src.getPageIndices();
    const copiedPages = await merged.copyPages(src, pageIndices);
    for (const page of copiedPages) {
      merged.addPage(page);
    }
  }
  return merged;
}

/**
 * バッファを CHUNK_SIZE ずつ分割して書き込む（2GB超対応）
 */
function writeInChunks(filePath, buffer) {
  const fd = fs.openSync(filePath, 'w');
  let offset = 0;
  while (offset < buffer.length) {
    const end = Math.min(offset + CHUNK_SIZE, buffer.length);
    fs.writeSync(fd, buffer, offset, end - offset);
    offset = end;
  }
  fs.closeSync(fd);
}

async function main() {
  console.log('=== PDF結合スクリプト開始 ===');

  // 1. 対象ファイル一覧を取得
  const allFiles = getSortedPdfFiles();
  console.log(`対象ファイル数: ${allFiles.length} 件`);

  // 2. BATCH_SIZE件ずつ中間PDFに結合
  const batchPaths = [];
  const totalBatches = Math.ceil(allFiles.length / BATCH_SIZE);

  for (let i = 0; i < totalBatches; i++) {
    const batchFiles = allFiles.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE);
    const batchIndex = String(i).padStart(5, '0');
    const batchPath = path.join(PAGES_DIR, `_batch_${batchIndex}.pdf`);

    console.log(`[${i + 1}/${totalBatches}] バッチ結合中: ${batchFiles.length} 件 → ${path.basename(batchPath)}`);

    const batchDoc = await mergePdfFiles(batchFiles);
    const batchBytes = await batchDoc.save();
    fs.writeFileSync(batchPath, batchBytes);
    batchPaths.push(batchPath);
  }

  console.log(`中間PDF ${batchPaths.length} 件を最終PDFに結合中...`);

  // 3. 中間PDFを全てまとめて最終PDF化
  const finalDoc = await mergePdfFiles(batchPaths);
  const finalBytes = await finalDoc.save();

  // 4. 最終PDFをCHUNK_SIZEずつ分割して書き込む
  console.log(`最終PDFを書き込み中: ${FINAL_PDF}`);
  console.log(`ファイルサイズ: ${(finalBytes.length / 1024 / 1024).toFixed(1)} MB`);
  writeInChunks(FINAL_PDF, finalBytes);

  // 5. 中間PDFを削除
  console.log('中間PDFを削除中...');
  for (const batchPath of batchPaths) {
    fs.unlinkSync(batchPath);
  }

  console.log('=== 完了 ===');
  console.log(`出力ファイル: ${FINAL_PDF}`);

  // 6. リンク注釈の追加
  const tocEntriesPath = path.join(__dirname, 'output', 'toc_entries.json');
  if (fs.existsSync(tocEntriesPath)) {
    console.log('=== リンク注釈を追加中 ===');
    const tocData = JSON.parse(fs.readFileSync(tocEntriesPath, 'utf8'));
    const mergedDoc = await PDFDocument.load(fs.readFileSync(FINAL_PDF));

    for (const entry of tocData.entries) {
      const tocPageIndex = tocData.tocStartPage + entry.tocPage;
      const tocPdfPage = mergedDoc.getPage(tocPageIndex);
      const destPdfPage = mergedDoc.getPage(entry.destPage);

      const [llx, lly, urx, ury] = entry.pdfRect;

      // GoToリンク注釈を追加
      const linkAnnotation = mergedDoc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Link'),
        Rect: mergedDoc.context.obj([llx, lly, urx, ury]),
        Border: mergedDoc.context.obj([0, 0, 0]),
        A: mergedDoc.context.obj({
          Type: PDFName.of('Action'),
          S: PDFName.of('GoTo'),
          D: mergedDoc.context.obj([destPdfPage.ref, PDFName.of('Fit')]),
        }),
      });

      const annotRef = mergedDoc.context.register(linkAnnotation);
      const existing = tocPdfPage.node.get(PDFName.of('Annots'));
      if (existing) {
        existing.push(annotRef);
      } else {
        tocPdfPage.node.set(
          PDFName.of('Annots'),
          mergedDoc.context.obj([annotRef])
        );
      }
    }

    console.log(`リンク注釈追加完了: ${tocData.entries.length}件`);
    // チャンク書き込みで保存
    const data = await mergedDoc.save();
    const fd = fs.openSync(FINAL_PDF, 'w');
    for (let pos = 0; pos < data.byteLength; pos += CHUNK_SIZE) {
      fs.writeSync(fd, data, pos, Math.min(CHUNK_SIZE, data.byteLength - pos));
    }
    fs.closeSync(fd);
  } else {
    console.log('toc_entries.json が見つかりません。リンク注釈はスキップします。');
  }
}

main().catch(err => {
  console.error('エラーが発生しました:', err);
  process.exit(1);
});
