# 福知山市例規集 PDF生成ツール

## 1. 概要

福知山市公式サイトに掲載されている例規集（条例・規則等の法令集）を自動取得し、タイトルページ・クリック可能な目次付きの1つのPDFファイルにまとめるツールです。

スクレイピング対象サイト:
https://www.city.fukuchiyama.lg.jp/reiki/reiki_taikei/taikei_default.html

条例数は約1,181件。全4ステップの処理を経て、GoToリンク付き目次を持つ完成PDFを生成します。

---

## 2. 要件

| 項目 | 内容 |
|------|------|
| Node.js | v18 以上推奨 |
| npm | v8 以上 |
| OS | macOS / Linux / Windows |
| メモリ | 8GB以上推奨（PDF結合時に大量メモリを使用） |
| ネットワーク | インターネット接続必須（スクレイピングのため） |

---

## 3. セットアップ

```bash
# リポジトリをクローン（またはファイルを配置）
cd Reiki

# 依存パッケージをインストール
npm install
```

インストールされる主なパッケージ:

| パッケージ | 用途 |
|------------|------|
| puppeteer | HeadlessブラウザでPDF生成 |
| pdf-lib | PDF結合・GoToリンク注釈付与 |
| axios | HTTPリクエスト（HTML取得） |
| cheerio | HTML解析（リンク抽出） |

---

## 4. 使い方

### 基本: 全ステップをまとめて実行

```bash
npm run build
```

`build.js` がオーケストレータとして機能し、スクレイピング → 重複除去 → 目次生成 → PDF結合の4ステップを順番に実行します。
各ステップは完了済みの場合はスキップされるため、**中断後の再開も安全**です。

---

### 個別実行: 各ステップを単独で動かす

| コマンド | 内容 |
|----------|------|
| `npm start` | ステップ1: 条例PDFをスクレイピング生成 |
| `npm run dedup` | ステップ2: 重複条例PDFを除去・連番振り直し |
| `npm run generate-toc` | ステップ3: 目次PDF生成 |
| `npm run merge` | ステップ4: 全PDF結合・目次リンク注釈付与 |

---

### オプション（build.js のみ）

| オプション | 内容 |
|------------|------|
| `--force` | 全スキップ条件を無視して全ステップを強制実行 |
| `--from=scrape` | ステップ1（スクレイピング）から再開 |
| `--from=dedup` | ステップ2（重複除去）から再開 |
| `--from=toc` | ステップ3（目次生成）から再開 |
| `--from=merge` | ステップ4（PDF結合）から再開 |

**使用例:**

```bash
# 目次生成からやり直す
node --max-old-space-size=32768 build.js --from=toc

# 全ステップを強制的に最初からやり直す
node --max-old-space-size=32768 build.js --force
```

---

### スキップ判定の仕組み

`build.js` は以下の条件でステップをスキップします:

| ステップ | スキップ条件 |
|----------|-------------|
| スクレイピング | `output/pages/` に500件以上PDFがある |
| 重複除去 | `output/.dedup_done` ファイルが存在する |
| 目次生成 | `001_toc.pdf` と `toc_entries.json` が両方存在する |
| PDF結合 | `reiki_fukuchiyama.pdf` が存在する |

---

## 5. 処理フロー詳細

```
ステップ1: scraper.js（npm start）
  - メインページ → 15編 → 各章 → 条例URLを収集
  - Puppeteerで各条例ページをPDF化（5並列）
  - タイトルページ・目次ページも生成
  - 既存PDFはスキップ（中断再開対応）

ステップ2: dedup.js（npm run dedup）
  - output/pages/ 内の重複条例PDFを除去
  - 同じ条例が複数章からリンクされて重複していた問題を解消
  - 連番を振り直し

ステップ3: generate_toc.js（npm run generate-toc）
  - サイト構造（編→章→条例）を再取得（グローバル重複除去あり）
  - 各条例PDFのページ数を集計してページ番号を計算
  - 編→章→条例の3階層構造付き目次PDFを生成
  - 各条例エントリーのクリック位置を toc_entries.json に保存

ステップ4: merge.js（npm run merge）
  - output/pages/ の全PDFを正しい順序で結合
    （000_title → 001_toc → 条例群をアルファベット順）
  - toc_entries.json を読んでGoToリンク注釈を追加
  - 50件バッチ処理 + 512MBチャンク書き込み（2GB超のPDF対応）
```

### PDF仕様

| 項目 | 設定値 |
|------|--------|
| 用紙サイズ | A4 |
| 上下マージン | 20mm |
| 左右マージン | 15mm |
| フォント | ヒラギノ明朝 / 游明朝（日本語明朝体） |
| 目次構造 | 編→章→条例の3階層、各エントリーがクリック可能リンク |

---

## 6. 出力ファイル

```
Reiki/
├── build.js
├── scraper.js
├── dedup.js
├── generate_toc.js
├── merge.js
├── package.json
├── errors.log                        ← エラー発生時のみ生成
└── output/
    ├── .dedup_done                   ← 重複除去完了マーカー
    ├── toc_entries.json              ← 目次リンク位置データ
    ├── reiki_fukuchiyama.pdf         ← 最終成果物
    └── pages/
        ├── 000_title.pdf             ← タイトルページ
        ├── 001_toc.pdf               ← 目次ページ
        └── 00002_〜01182_*.pdf       ← 条例1,181件
```

| ファイル | 説明 |
|----------|------|
| `output/reiki_fukuchiyama.pdf` | タイトル・目次・全条例を1つにまとめた完成PDF |
| `output/toc_entries.json` | 目次の各エントリーとPDF内クリック位置の対応データ |
| `output/pages/*.pdf` | 各条例の個別PDF（中間ファイル） |
| `output/.dedup_done` | 重複除去が完了したことを示すマーカーファイル |
| `errors.log` | 取得・変換に失敗したURLとエラー内容の記録 |

---

## 7. エラー対応・トラブルシューティング

### errors.log について

取得やPDF変換に失敗した場合、プロジェクトルートの `errors.log` に記録されます。

```
[2025-10-01T00:00:00.000Z] https://www.city.fukuchiyama.lg.jp/.../xxx.html: エラーメッセージ
```

### 途中で中断した場合

`build.js` はスキップ判定を持つため、**そのまま再実行するだけで続きから再開**できます。

```bash
npm run build
```

特定のステップからやり直したい場合は `--from` オプションを使用します。

```bash
# 目次生成からやり直す例
node --max-old-space-size=32768 build.js --from=toc
```

### 全件を最初からやり直す場合

```bash
# 中間ファイルをすべて削除してからやり直す
rm -rf output/
npm run build
```

### メモリ不足エラーが出る場合

PDF結合ステップ（ステップ4）は大量のメモリを消費します。
`package.json` の各スクリプトには `--max-old-space-size` オプションで上限を設定済みですが、それでも失敗する場合は他のアプリケーションを終了してから再実行してください。

| スクリプト | メモリ上限 |
|------------|-----------|
| `npm run build` | 32GB |
| `npm start` | 32GB |
| `npm run merge` | 32GB |
| `npm run generate-toc` | 8GB |
| `npm run dedup` | Node.js デフォルト |

### ネットワークエラー・タイムアウトが多い場合

スクレイピング中にネットワークエラーが多発する場合は、一度中断して時間をおいてから再実行してください。既に生成済みのPDFはスキップされるため、無駄な再取得は発生しません。
