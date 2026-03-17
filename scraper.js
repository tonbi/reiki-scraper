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
const FINAL_PDF = path.join(OUTPUT_DIR, 'reiki_fukuchiyama.pdf');
const ERRORS_LOG = path.join(__dirname, 'errors.log');
const CONCURRENCY = 5;

// ディレクトリ作成
if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });
if (!fs.existsSync(PAGES_DIR)) fs.mkdirSync(PAGES_DIR, { recursive: true });

// URLをファイル名に変換
function urlToFilename(url) {
  return url.replace(/[^a-zA-Z0-9]/g, '_') + '.pdf';
}

// sleep関数
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// エラー記録
function logError(url, error) {
  const msg = `[${new Date().toISOString()}] ${url}: ${error}\n`;
  fs.appendFileSync(ERRORS_LOG, msg);
}

// フェーズ1: リンク収集
async function collectLinks() {
  console.log('=== フェーズ1: リンク収集開始 ===');

  const structure = []; // [{title, url, chapters: [{title, url, reiki: [{title, url}]}]}]

  // メインページ取得
  const mainRes = await axios.get(MAIN_URL, { responseType: 'arraybuffer' });
  const mainHtml = Buffer.from(mainRes.data).toString('utf8');
  const $main = cheerio.load(mainHtml);

  // 編リンク収集 (r_taikei_01.html ~ r_taikei_15.html)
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

      // 章リンク収集
      $hen('a[href]').each((i, el) => {
        const href = $hen(el).attr('href');
        const text = $hen(el).text().trim();
        if (href && (href.includes('reiki_taikei') || href.match(/r_taikei_\d+_\d+/))) {
          const url = new URL(href, hen.url).href;
          if (
            url.includes('reiki_taikei') &&
            !henData.chapters.find(c => c.url === url) &&
            url !== hen.url
          ) {
            henData.chapters.push({ title: text, url, reiki: [] });
          }
        }
      });

      // 各章から条例リンク収集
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
              if (!chapter.reiki.find(r => r.url === url)) {
                chapter.reiki.push({ title: text, url });
              }
            }
          });
        } catch (e) {
          logError(chapter.url, e.message);
        }
        await sleep(200);
      }
    } catch (e) {
      logError(hen.url, e.message);
    }

    structure.push(henData);
    await sleep(200);
  }

  // 全条例URLのフラットリスト
  const allReiki = [];
  for (const hen of structure) {
    for (const chap of hen.chapters) {
      for (const reiki of chap.reiki) {
        allReiki.push(reiki);
      }
    }
  }

  console.log(`収集完了: 条例${allReiki.length}件`);
  return { structure, allReiki };
}

// タイトルページHTML生成
function createTitleHtml() {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<style>
  body {
    margin: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100vh;
    font-family: 'Hiragino Mincho ProN', 'Yu Mincho', serif;
  }
  .container { text-align: center; }
  h1 { font-size: 48px; margin-bottom: 20px; }
  p { font-size: 18px; color: #555; }
</style>
</head>
<body>
  <div class="container">
    <h1>福知山市例規集</h1>
    <p>内容現在 令和7年10月1日</p>
  </div>
</body>
</html>`;
}

// 目次HTML生成
function createTocHtml(structure) {
  let tocItems = '';
  for (const hen of structure) {
    tocItems += `<div class="hen"><span>${hen.title}</span></div>`;
    for (const chap of hen.chapters) {
      tocItems += `<div class="chapter"><span>${chap.title}</span></div>`;
      for (const reiki of chap.reiki) {
        tocItems += `<div class="reiki"><span>${reiki.title}</span></div>`;
      }
    }
  }

  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<style>
  body {
    font-family: 'Hiragino Mincho ProN', 'Yu Mincho', serif;
    padding: 20mm 15mm;
  }
  h1 {
    font-size: 24px;
    text-align: center;
    border-bottom: 2px solid #333;
    padding-bottom: 10px;
    margin-bottom: 20px;
  }
  .hen { font-size: 14px; font-weight: bold; margin-top: 12px; }
  .chapter { font-size: 12px; font-weight: bold; margin-left: 20px; margin-top: 6px; }
  .reiki { font-size: 11px; margin-left: 40px; margin-top: 3px; }
</style>
</head>
<body>
  <h1>目次</h1>
  ${tocItems}
</body>
</html>`;
}

// フェーズ2: PDF生成
async function generatePDFs(structure, allReiki) {
  console.log('=== フェーズ2: PDF生成開始 ===');

  const browser = await puppeteer.launch({
    args: ['--lang=ja', '--no-sandbox', '--disable-setuid-sandbox'],
    headless: true,
  });

  const pdfFiles = [];

  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(30000);

    const pdfOptions = {
      format: 'A4',
      margin: { top: '20mm', bottom: '20mm', left: '15mm', right: '15mm' },
    };

    // タイトルページ
    const titleFile = path.join(PAGES_DIR, '000_title.pdf');
    if (!fs.existsSync(titleFile)) {
      await page.setContent(createTitleHtml(), { waitUntil: 'domcontentloaded' });
      await page.pdf({ ...pdfOptions, path: titleFile });
      console.log('[タイトルページ] 生成完了');
    } else {
      console.log('[タイトルページ] スキップ（既存）');
    }
    pdfFiles.push(titleFile);

    // 目次ページ
    const tocFile = path.join(PAGES_DIR, '001_toc.pdf');
    if (!fs.existsSync(tocFile)) {
      await page.setContent(createTocHtml(structure), { waitUntil: 'domcontentloaded' });
      await page.pdf({ ...pdfOptions, path: tocFile });
      console.log('[目次ページ] 生成完了');
    } else {
      console.log('[目次ページ] スキップ（既存）');
    }
    pdfFiles.push(tocFile);

    // 各条例ページ（並列処理）
    const total = allReiki.length;
    const tasks = allReiki.map((reiki, i) => ({
      reiki,
      index: i,
      filepath: path.join(PAGES_DIR, `${String(i + 2).padStart(5, '0')}_${urlToFilename(reiki.url)}`)
    }));
    const reikiPdfFiles = new Array(allReiki.length).fill(null);

    async function worker() {
      const workerPage = await browser.newPage();
      workerPage.setDefaultTimeout(30000);
      const workerPdfOptions = { format: 'A4', margin: { top: '20mm', bottom: '20mm', left: '15mm', right: '15mm' } };

      while (tasks.length > 0) {
        const task = tasks.shift();
        if (!task) break;
        const { reiki, index, filepath } = task;

        if (fs.existsSync(filepath)) {
          console.log(`[${index + 1}/${total}] スキップ（既存）: ${reiki.title}`);
          reikiPdfFiles[index] = filepath;
          continue;
        }

        console.log(`[${index + 1}/${total}] ${reiki.title} を処理中...`);
        let success = false;
        for (let retry = 0; retry < 3; retry++) {
          try {
            await workerPage.goto(reiki.url, { waitUntil: 'load', timeout: 30000 });
            await workerPage.pdf({ ...workerPdfOptions, path: filepath });
            success = true;
            break;
          } catch (e) {
            console.error(`  リトライ ${retry + 1}/3: ${e.message}`);
            await sleep(1000);
          }
        }

        if (!success) {
          logError(reiki.url, 'Max retries exceeded');
          console.error(`  スキップ（エラー）: ${reiki.title}`);
        } else {
          reikiPdfFiles[index] = filepath;
        }

        await sleep(200);
      }

      await workerPage.close();
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

    for (const f of reikiPdfFiles) {
      if (f) pdfFiles.push(f);
    }
  } finally {
    await browser.close();
  }

  return pdfFiles;
}

// フェーズ3: PDF結合（バッチ処理でメモリ節約）
async function mergePDFs(pdfFiles) {
  console.log('=== フェーズ3: PDF結合開始 ===');
  console.log(`結合するPDF: ${pdfFiles.length}件`);

  const BATCH_SIZE = 50;
  const batchFiles = [];

  // 50件ずつ中間PDFに結合
  for (let batchStart = 0; batchStart < pdfFiles.length; batchStart += BATCH_SIZE) {
    const batch = pdfFiles.slice(batchStart, batchStart + BATCH_SIZE);
    const batchPdf = await PDFDocument.create();

    for (const file of batch) {
      if (!fs.existsSync(file)) continue;
      try {
        const bytes = fs.readFileSync(file);
        const pdf = await PDFDocument.load(bytes);
        const pages = await batchPdf.copyPages(pdf, pdf.getPageIndices());
        pages.forEach(p => batchPdf.addPage(p));
      } catch (e) {
        console.error(`  結合エラー: ${file}: ${e.message}`);
      }
    }

    const batchPath = path.join(PAGES_DIR, `_batch_${String(batchStart).padStart(5, '0')}.pdf`);
    const batchData = await batchPdf.save();
    const batchFd = fs.openSync(batchPath, 'w');
    const CHUNK_SIZE = 512 * 1024 * 1024;
    for (let pos = 0; pos < batchData.byteLength; pos += CHUNK_SIZE) {
      fs.writeSync(batchFd, batchData, pos, Math.min(CHUNK_SIZE, batchData.byteLength - pos));
    }
    fs.closeSync(batchFd);
    batchFiles.push(batchPath);
    console.log(`  バッチ結合中... ${Math.min(batchStart + BATCH_SIZE, pdfFiles.length)}/${pdfFiles.length}`);
  }

  // 中間PDFをまとめて最終PDF化
  const finalPdf = await PDFDocument.create();
  for (const batchFile of batchFiles) {
    const bytes = fs.readFileSync(batchFile);
    const pdf = await PDFDocument.load(bytes);
    const pages = await finalPdf.copyPages(pdf, pdf.getPageIndices());
    pages.forEach(p => finalPdf.addPage(p));
    fs.unlinkSync(batchFile); // 中間ファイルを削除
  }

  const data = await finalPdf.save();
  const fd = fs.openSync(FINAL_PDF, 'w');
  const CHUNK_SIZE = 512 * 1024 * 1024; // 512MBずつ書き込み
  for (let pos = 0; pos < data.byteLength; pos += CHUNK_SIZE) {
    fs.writeSync(fd, data, pos, Math.min(CHUNK_SIZE, data.byteLength - pos));
  }
  fs.closeSync(fd);
  console.log('=== 完了 ===');
  console.log(`出力先: ${FINAL_PDF}`);
}

// メイン処理
async function main() {
  console.log('福知山市例規集 PDF生成開始');

  const { structure, allReiki } = await collectLinks();
  const pdfFiles = await generatePDFs(structure, allReiki);
  await mergePDFs(pdfFiles);
}

main().catch(err => {
  console.error('致命的エラー:', err);
  process.exit(1);
});
