'use strict';

const puppeteer = require('puppeteer');
const { PDFDocument } = require('pdf-lib');
const axios = require('axios');
const cheerio = require('cheerio');
const fs = require('fs');
const path = require('path');

const BASE_URL = 'https://www.city.fukuchiyama.lg.jp/reiki/reiki_taikei/';
const MAIN_URL = BASE_URL + 'taikei_default.html';
const OUTPUT_DIR = path.join(__dirname, 'output');
const PAGES_DIR = path.join(OUTPUT_DIR, 'pages');
const TOC_ENTRIES_JSON = path.join(OUTPUT_DIR, 'toc_entries.json');
const TOC_PDF = path.join(PAGES_DIR, '001_toc.pdf');

// ページ寸法定数
const VP_WIDTH = 794;
const VP_HEIGHT = 1123;
const MARGIN_V = 75;
const MARGIN_H = 57;
const CONTENT_HEIGHT = VP_HEIGHT - MARGIN_V * 2; // 973px
const SCALE = 595.28 / 794; // CSS px → PDF pt
const PDF_HEIGHT = 841.89;

// エントリー高さ
const HEIGHT_TITLE = 50;   // 「目次」見出し
const HEIGHT_HEN = 32;     // 編ヘッダー
const HEIGHT_SHO = 24;     // 章ヘッダー
const HEIGHT_ENTRY = 22;   // 条例エントリー
const HEIGHT_SPACE = 8;    // セクション間スペース

// sleep
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ファイル名から k103RG番号を抽出してURLを復元
// urlToFilename は全非英数字を _ に変換するため完全逆変換は不可能。
// k103RG番号が一意のIDとなるのでそれを使う。
function filenameToUrl(filename) {
  const match = filename.match(/k103RG(\d+)/);
  if (!match) return null;
  return `https://www.city.fukuchiyama.lg.jp/reiki/reiki_honbun/k103RG${match[1]}.html`;
}

// ステップ1: サイト構造の収集（グローバル重複除去あり）
async function collectStructure() {
  console.log('=== ステップ1: サイト構造収集開始 ===');

  const structure = [];
  const seenUrls = new Set();

  const mainRes = await axios.get(MAIN_URL, { responseType: 'arraybuffer' });
  const mainHtml = Buffer.from(mainRes.data).toString('utf8');
  const $main = cheerio.load(mainHtml);

  const henLinks = [];
  $main('a[href]').each((i, el) => {
    const href = $main(el).attr('href');
    const text = $main(el).text().trim();
    if (href && href.match(/r_taikei_\d+\.html/)) {
      const url = new URL(href, MAIN_URL).href;
      if (!henLinks.find(l => l.url === url)) {
        henLinks.push({ title: text, url });
      }
    }
  });

  console.log(`編リンク: ${henLinks.length}件`);

  for (const hen of henLinks) {
    console.log(`  処理中: ${hen.title}`);
    const henData = { title: hen.title, url: hen.url, chapters: [] };

    try {
      const henRes = await axios.get(hen.url, { responseType: 'arraybuffer' });
      const henHtml = Buffer.from(henRes.data).toString('utf8');
      const $hen = cheerio.load(henHtml);

      // この編の番号を抽出（例: r_taikei_01.html → "01"）
      const henNumMatch = hen.url.match(/r_taikei_(\d+)\.html/);
      const henNum = henNumMatch ? henNumMatch[1] : null;
      // この編の章だけにマッチするパターン（例: r_taikei_01_XX.html）
      const chapPattern = henNum ? new RegExp(`r_taikei_${henNum}_\\d+`) : /r_taikei_\d+_\d+/;

      $hen('a[href]').each((i, el) => {
        const href = $hen(el).attr('href');
        const text = $hen(el).text().trim();
        if (href && chapPattern.test(href)) {
          const url = new URL(href, hen.url).href;
          if (!henData.chapters.find(c => c.url === url)) {
            henData.chapters.push({ title: text, url, reiki: [] });
          }
        }
      });

      for (const chapter of henData.chapters) {
        try {
          const chapRes = await axios.get(chapter.url, { responseType: 'arraybuffer' });
          const chapHtml = Buffer.from(chapRes.data).toString('utf8');
          const $chap = cheerio.load(chapHtml);

          $chap('a[href]').each((i, el) => {
            const href = $chap(el).attr('href');
            const text = $chap(el).text().trim();
            if (href && href.includes('reiki_honbun')) {
              const url = new URL(href, chapter.url).href;
              if (!seenUrls.has(url)) {
                seenUrls.add(url);
                chapter.reiki.push({ title: text, url });
              }
            }
          });
        } catch (e) {
          console.error(`  章の取得エラー: ${chapter.url}: ${e.message}`);
        }
        await sleep(200);
      }
    } catch (e) {
      console.error(`  編の取得エラー: ${hen.url}: ${e.message}`);
    }

    structure.push(henData);
    await sleep(200);
  }

  let totalReiki = 0;
  for (const hen of structure) {
    for (const chap of hen.chapters) {
      totalReiki += chap.reiki.length;
    }
  }
  console.log(`構造収集完了: 条例${totalReiki}件（重複除去済み）`);
  return structure;
}

// ステップ2: 条例ファイルとのマッチング
function matchFiles(structure) {
  console.log('=== ステップ2: ファイルマッチング ===');

  const allFiles = fs.readdirSync(PAGES_DIR).filter(f =>
    f.endsWith('.pdf') &&
    !f.startsWith('000_') &&
    !f.startsWith('001_') &&
    !f.includes('_batch_')
  );

  // URLをキーにファイルパスのマップを作成
  const urlToFile = new Map();
  for (const filename of allFiles) {
    try {
      const url = filenameToUrl(filename);
      urlToFile.set(url, path.join(PAGES_DIR, filename));
    } catch (e) {
      // 変換できないファイルはスキップ
    }
  }

  let matched = 0;
  let skipped = 0;
  for (const hen of structure) {
    for (const chap of hen.chapters) {
      for (const reiki of chap.reiki) {
        const filePath = urlToFile.get(reiki.url);
        if (filePath) {
          reiki.filePath = filePath;
          matched++;
        } else {
          skipped++;
        }
      }
    }
  }

  console.log(`マッチング完了: ${matched}件マッチ, ${skipped}件スキップ`);
  return structure;
}

// ステップ3: 各条例PDFのページ数取得（並列5件）
async function getPageCounts(structure) {
  console.log('=== ステップ3: ページ数取得 ===');

  // マッチ済み条例のフラットリストを作成
  const entries = [];
  for (const hen of structure) {
    for (const chap of hen.chapters) {
      for (const reiki of chap.reiki) {
        if (reiki.filePath) {
          entries.push(reiki);
        }
      }
    }
  }

  const CONCURRENCY = 5;
  let processed = 0;

  async function processChunk(chunk) {
    await Promise.all(chunk.map(async (reiki) => {
      try {
        const bytes = fs.readFileSync(reiki.filePath);
        const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
        reiki.pageCount = doc.getPageCount();
      } catch (e) {
        console.error(`  ページ数取得エラー: ${reiki.filePath}: ${e.message}`);
        reiki.pageCount = 1;
      }
      processed++;
      if (processed % 100 === 0) {
        console.log(`  ページ数取得中: ${processed}/${entries.length}`);
      }
    }));
  }

  for (let i = 0; i < entries.length; i += CONCURRENCY) {
    await processChunk(entries.slice(i, i + CONCURRENCY));
  }

  console.log(`ページ数取得完了: ${entries.length}件`);
  return structure;
}

// TOCページ数の推定
function estimateTocPageCount(structure) {
  let totalHeight = HEIGHT_TITLE; // 「目次」見出し

  for (const hen of structure) {
    // 編: スペース + ヘッダー
    totalHeight += HEIGHT_SPACE + HEIGHT_HEN;
    for (const chap of hen.chapters) {
      // 章ヘッダー
      totalHeight += HEIGHT_SHO;
      for (const reiki of chap.reiki) {
        if (reiki.filePath) {
          totalHeight += HEIGHT_ENTRY;
        }
      }
    }
  }

  return Math.ceil(totalHeight / CONTENT_HEIGHT);
}

// ステップ4: ページオフセット計算
function calculatePageOffsets(structure, tocPageCount) {
  const titlePageCount = 1;
  let currentOffset = titlePageCount + tocPageCount;

  const allEntries = [];
  let reikiIndex = 0;

  for (const hen of structure) {
    for (const chap of hen.chapters) {
      for (const reiki of chap.reiki) {
        if (reiki.filePath) {
          reiki.reikiIndex = reikiIndex;
          reiki.destPage = currentOffset;
          currentOffset += reiki.pageCount || 1;
          reikiIndex++;
          allEntries.push(reiki);
        }
      }
    }
  }

  return allEntries;
}

// TOCページのHTMLを生成する（1ページ分のエントリーリストを受け取る）
function buildTocPageHtml(pageEntries, isFirstPage) {
  let bodyHtml = '';

  if (isFirstPage) {
    bodyHtml += `<div class="page-title">目次</div>`;
  }

  for (const item of pageEntries) {
    if (item.type === 'hen') {
      bodyHtml += `<div class="hen">${escapeHtml(item.title)}</div>`;
    } else if (item.type === 'sho') {
      bodyHtml += `<div class="sho">${escapeHtml(item.title)}</div>`;
    } else if (item.type === 'space') {
      bodyHtml += `<div class="space"></div>`;
    } else if (item.type === 'entry') {
      bodyHtml += `<div class="entry" data-index="${item.reikiIndex}">` +
        `<span class="title">${escapeHtml(item.title)}</span>` +
        `<span class="page-num">${item.destPage + 1}</span>` +
        `</div>`;
    }
  }

  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    width: 794px; height: 1123px; overflow: hidden;
    font-family: 'Hiragino Mincho ProN', 'Yu Mincho', serif;
    padding: 75px 57px;
  }
  .page-title { height: 50px; font-size: 24px; font-weight: bold;
    text-align: center; border-bottom: 2px solid #333; line-height: 50px; }
  .hen { height: 32px; font-size: 14px; font-weight: bold;
    margin-top: 8px; line-height: 32px; color: #222; }
  .sho { height: 24px; font-size: 12px; font-weight: bold;
    margin-left: 16px; line-height: 24px; color: #444; }
  .entry { height: 22px; font-size: 11px; display: flex;
    justify-content: space-between; line-height: 22px;
    margin-left: 32px; cursor: pointer; }
  .entry:hover { background: #f0f0f0; }
  .entry .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
  .entry .page-num { margin-left: 8px; color: #666; flex-shrink: 0; }
  .space { height: 8px; }
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// 全TOCエントリーをページ分割する
function paginateTocEntries(structure) {
  // まずフラットなアイテムリストを作成
  const items = [];

  items.push({ type: 'title', height: HEIGHT_TITLE });

  for (const hen of structure) {
    items.push({ type: 'space', height: HEIGHT_SPACE });
    items.push({ type: 'hen', title: hen.title, height: HEIGHT_HEN });
    for (const chap of hen.chapters) {
      items.push({ type: 'sho', title: chap.title, height: HEIGHT_SHO });
      for (const reiki of chap.reiki) {
        if (reiki.filePath) {
          items.push({
            type: 'entry',
            title: reiki.title,
            reikiIndex: reiki.reikiIndex,
            destPage: reiki.destPage,
            height: HEIGHT_ENTRY
          });
        }
      }
    }
  }

  // ページ分割
  const pages = [];
  let currentPage = [];
  let currentHeight = 0;
  let isFirstPage = true;

  for (const item of items) {
    if (item.type === 'title') {
      // タイトルは最初のページの先頭に固定
      currentPage.push(item);
      currentHeight += item.height;
      continue;
    }

    if (currentHeight + item.height > CONTENT_HEIGHT) {
      pages.push({ items: currentPage, isFirstPage });
      currentPage = [];
      currentHeight = 0;
      isFirstPage = false;
    }

    currentPage.push(item);
    currentHeight += item.height;
  }

  if (currentPage.length > 0) {
    pages.push({ items: currentPage, isFirstPage });
  }

  return pages;
}

// ステップ5: TOC HTMLページの生成と描画
async function generateTocPages(structure, allEntries) {
  console.log('=== ステップ5: TOCページ生成 ===');

  const pages = paginateTocEntries(structure);
  console.log(`TOCページ数: ${pages.length}ページ`);

  const browser = await puppeteer.launch({
    args: ['--lang=ja', '--no-sandbox', '--disable-setuid-sandbox'],
    headless: true,
  });

  const tocPagePdfs = [];
  // reikiIndex → { tocPage, pdfRect } のマップ
  const entryPositions = new Map();

  const tempDir = path.join(OUTPUT_DIR, '_toc_temp');
  if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: VP_WIDTH, height: VP_HEIGHT, deviceScaleFactor: 1 });

    for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
      const { items, isFirstPage } = pages[pageIndex];
      const html = buildTocPageHtml(items, isFirstPage);

      await page.setContent(html, { waitUntil: 'domcontentloaded' });

      // バウンディングボックスを取得
      const boxes = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('.entry')).map(el => {
          const rect = el.getBoundingClientRect();
          return {
            dataIndex: parseInt(el.dataset.index, 10),
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height
          };
        });
      });

      // PDF座標に変換して記録
      for (const box of boxes) {
        const llx = box.left * SCALE;
        const ury = PDF_HEIGHT - box.top * SCALE;
        const urx = (box.left + box.width) * SCALE;
        const lly = PDF_HEIGHT - (box.top + box.height) * SCALE;
        entryPositions.set(box.dataIndex, {
          tocPage: pageIndex,
          pdfRect: [llx, lly, urx, ury]
        });
      }

      // PDF保存
      const pagePdfPath = path.join(tempDir, `toc_page_${String(pageIndex).padStart(4, '0')}.pdf`);
      await page.pdf({
        path: pagePdfPath,
        width: '794px',
        height: '1123px',
        printBackground: true
      });
      tocPagePdfs.push(pagePdfPath);

      if ((pageIndex + 1) % 10 === 0 || pageIndex === pages.length - 1) {
        console.log(`  TOCページ生成中: ${pageIndex + 1}/${pages.length}`);
      }
    }
  } finally {
    await browser.close();
  }

  return { tocPagePdfs, entryPositions, tocPageCount: pages.length };
}

// ステップ6: 位置データをJSONに保存
// estimatedTocPageCount: ページ番号計算に使った推定値（後でdiff計算に使う）
function saveTocEntries(allEntries, entryPositions, tocPageCount, estimatedTocPageCount) {
  console.log('=== ステップ6: 位置データ保存 ===');

  const titlePageCount = 1;
  const entries = allEntries.map(reiki => {
    const pos = entryPositions.get(reiki.reikiIndex);
    if (!pos) return null;
    return {
      reikiIndex: reiki.reikiIndex,
      url: reiki.url,
      title: reiki.title,
      destPage: reiki.destPage,
      tocPage: pos.tocPage,
      pdfRect: pos.pdfRect
    };
  }).filter(Boolean);

  const tocData = {
    tocStartPage: titlePageCount, // 0-indexed, title=0
    tocPageCount: estimatedTocPageCount, // 推定値を保存（後でupdateTocEntriesで実際の値に更新）
    entries
  };

  fs.writeFileSync(TOC_ENTRIES_JSON, JSON.stringify(tocData, null, 2), 'utf8');
  console.log(`保存完了: ${TOC_ENTRIES_JSON} (${entries.length}件)`);
  return tocData;
}

// ステップ7: TOCページPDFを結合して001_toc.pdfとして保存
async function mergeTocPages(tocPagePdfs) {
  console.log('=== ステップ7: TOCページ結合 ===');

  const merged = await PDFDocument.create();
  for (const pagePdf of tocPagePdfs) {
    const bytes = fs.readFileSync(pagePdf);
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const copied = await merged.copyPages(src, src.getPageIndices());
    for (const p of copied) merged.addPage(p);
  }

  const data = await merged.save();
  const CHUNK_SIZE = 512 * 1024 * 1024;
  const fd = fs.openSync(TOC_PDF, 'w');
  for (let pos = 0; pos < data.byteLength; pos += CHUNK_SIZE) {
    fs.writeSync(fd, data, pos, Math.min(CHUNK_SIZE, data.byteLength - pos));
  }
  fs.closeSync(fd);

  console.log(`TOC PDF保存完了: ${TOC_PDF}`);

  // 一時ファイル削除
  const tempDir = path.join(OUTPUT_DIR, '_toc_temp');
  for (const f of tocPagePdfs) {
    try { fs.unlinkSync(f); } catch (e) { /* ignore */ }
  }
  try { fs.rmdirSync(tempDir); } catch (e) { /* ignore */ }
}

// ステップ8: toc_entries.jsonのページ番号更新
// tocData.tocPageCount には推定値が入っており、tocPageCount には実際の値が入っている
function updateTocEntries(tocData, tocPageCount) {
  console.log('=== ステップ8: ページ番号更新 ===');

  // destPageを再計算: 推定値と実際値の差分を全エントリーに加算する
  const estimatedTocPageCount = tocData.tocPageCount; // saveTocEntriesで保存した推定値
  const diff = tocPageCount - estimatedTocPageCount;

  if (diff !== 0) {
    for (const entry of tocData.entries) {
      entry.destPage += diff;
    }
    tocData.tocPageCount = tocPageCount;
    fs.writeFileSync(TOC_ENTRIES_JSON, JSON.stringify(tocData, null, 2), 'utf8');
    console.log(`ページ番号を${diff > 0 ? '+' : ''}${diff}で更新`);
  } else {
    console.log('ページ番号の更新は不要');
  }
}

// メイン処理
async function main() {
  console.log('=== 目次PDF生成スクリプト開始 ===');

  // ステップ1: 構造収集
  let structure = await collectStructure();

  // ステップ2: ファイルマッチング
  structure = matchFiles(structure);

  // ステップ3: ページ数取得
  structure = await getPageCounts(structure);

  // TOCページ数推定
  const estimatedTocPageCount = estimateTocPageCount(structure);
  console.log(`TOCページ数（推定）: ${estimatedTocPageCount}ページ`);

  // ステップ4: ページオフセット計算（推定値を使用）
  const allEntries = calculatePageOffsets(structure, estimatedTocPageCount);
  console.log(`条例エントリー数: ${allEntries.length}件`);

  // ステップ5: TOCページ生成
  const { tocPagePdfs, entryPositions, tocPageCount } = await generateTocPages(structure, allEntries);

  // ステップ6: 位置データ保存（推定値を渡す）
  const tocData = saveTocEntries(allEntries, entryPositions, tocPageCount, estimatedTocPageCount);

  // ステップ7: TOCページ結合
  await mergeTocPages(tocPagePdfs);

  // ステップ8: ページ番号更新（実際のtocPageCountで再計算）
  updateTocEntries(tocData, tocPageCount);

  console.log('=== 目次PDF生成完了 ===');
}

main().catch(err => {
  console.error('致命的エラー:', err);
  process.exit(1);
});
