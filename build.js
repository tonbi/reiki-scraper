'use strict';

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// ===== 定数 =====
const OUTPUT_DIR = path.join(__dirname, 'output');
const PAGES_DIR = path.join(OUTPUT_DIR, 'pages');
const DEDUP_MARKER = path.join(OUTPUT_DIR, '.dedup_done');
const TOC_PDF = path.join(PAGES_DIR, '001_toc.pdf');
const TOC_JSON = path.join(OUTPUT_DIR, 'toc_entries.json');
const FINAL_PDF = path.join(OUTPUT_DIR, 'reiki_fukuchiyama.pdf');

// ===== コマンドライン引数の解析 =====
const args = process.argv.slice(2);
const force = args.includes('--force');

const fromArg = args.find(a => a.startsWith('--from='));
const fromStep = fromArg ? fromArg.split('=')[1] : 'scrape';

const STEP_ORDER = ['scrape', 'dedup', 'toc', 'merge'];
const fromIndex = STEP_ORDER.indexOf(fromStep);
if (fromIndex === -1) {
  console.error(`[エラー] --from に無効な値が指定されました: "${fromStep}"`);
  console.error(`有効な値: scrape / dedup / toc / merge`);
  process.exit(1);
}

// ===== output/ ディレクトリを自動作成 =====
if (!fs.existsSync(OUTPUT_DIR)) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}

// ===== スキップ判定関数 =====

function shouldSkipScrape() {
  if (!fs.existsSync(PAGES_DIR)) return false;
  // 記事PDFを数える（001_toc.pdf は除く）
  const files = fs.readdirSync(PAGES_DIR).filter(f => f.endsWith('.pdf') && f !== '001_toc.pdf');
  return files.length >= 500;
}

function shouldSkipDedup() {
  return fs.existsSync(DEDUP_MARKER);
}

function shouldSkipToc() {
  return fs.existsSync(TOC_PDF) && fs.existsSync(TOC_JSON);
}

function shouldSkipMerge() {
  return fs.existsSync(FINAL_PDF);
}

// ===== ステップ実行関数 =====

function runStep(stepName, command, skipFn, stepKey) {
  // --from で指定されたステップより前は強制スキップ
  const stepIndex = STEP_ORDER.indexOf(stepKey);
  if (!force && stepIndex < fromIndex) {
    console.log(`[スキップ] ${stepName}（--from 指定による）`);
    return false; // 実行しなかった
  }

  if (!force && skipFn()) {
    console.log(`[スキップ] ${stepName}（完了済みのため）`);
    return false; // 実行しなかった
  }

  console.log(`[実行中] ${stepName}...`);
  try {
    execSync(command, { stdio: 'inherit' });
  } catch (err) {
    console.error(`[エラー] ${stepName} の実行中にエラーが発生しました`);
    console.error(err.message);
    process.exit(1);
  }
  console.log(`[完了] ${stepName}`);
  return true; // 実行した
}

// ===== メイン処理 =====

console.log('=== 福知山市例規集 PDF生成ビルド開始 ===');
if (force) console.log('（--force モード: 全ステップを強制実行）');
if (fromStep !== 'scrape') console.log(`（--from=${fromStep}: ステップ "${fromStep}" から開始）`);

// ステップ1: スクレイピング
runStep(
  'スクレイピング',
  'node --max-old-space-size=32768 scraper.js',
  shouldSkipScrape,
  'scrape'
);

// ステップ2: 重複除去
const dedupExecuted = runStep(
  '重複除去',
  'node dedup.js',
  shouldSkipDedup,
  'dedup'
);

// 重複除去が実行されて正常完了した場合のみマーカーを作成
if (dedupExecuted) {
  const now = new Date().toISOString();
  fs.writeFileSync(DEDUP_MARKER, `dedup completed at ${now}\n`, 'utf8');
}

// ステップ3: 目次生成
runStep(
  '目次生成',
  'node --max-old-space-size=8192 generate_toc.js',
  shouldSkipToc,
  'toc'
);

// ステップ4: PDF結合
runStep(
  'PDF結合',
  'node --max-old-space-size=32768 merge.js',
  shouldSkipMerge,
  'merge'
);

console.log('=== ビルド完了: output/reiki_fukuchiyama.pdf ===');
