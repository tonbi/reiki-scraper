# 福知山市例規集 PDF生成ツール

## 1. 概要

福知山市公式サイトに掲載されている例規集（条例・規則等の法令集）を自動取得し、タイトルページ・目次付きの1つのPDFファイルにまとめるツールです。

スクレイピング対象サイト:
https://www.city.fukuchiyama.lg.jp/reiki/reiki_taikei/taikei_default.html

---

## 2. 要件

| 項目 | 内容 |
|------|------|
| Node.js | v18 以上推奨 |
| npm | v8 以上 |
| OS | macOS / Linux / Windows |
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
| puppeteer | ブラウザ操作・PDF出力 |
| pdf-lib | 複数PDFの結合 |
| axios | HTTPリクエスト（HTML取得） |
| cheerio | HTML解析（リンク抽出） |

---

## 4. 使い方

### 実行コマンド

```bash
npm start
# または
node scraper.js
```

### 実行の流れ（コンソール表示）

```
福知山市例規集 PDF生成開始
=== フェーズ1: リンク収集開始 ===
  処理中: 第1編 ...
=== フェーズ2: PDF生成開始 ===
  [1/XXX] ○○条例 を処理中...
=== フェーズ3: PDF結合開始 ===
=== 完了 ===
出力先: /path/to/output/reiki_fukuchiyama.pdf
```

---

## 5. 仕様

### スクレイピング対象 URL

- メインページ: `https://www.city.fukuchiyama.lg.jp/reiki/reiki_taikei/taikei_default.html`
- 編ページ: `r_taikei_01.html` ～ `r_taikei_15.html`（最大15編）
- 各条例本文: `reiki_honbun` を含む URL

### PDF仕様

| 項目 | 設定値 |
|------|--------|
| 用紙サイズ | A4 |
| 上下マージン | 20mm |
| 左右マージン | 15mm |
| フォント（タイトル・目次） | 游明朝 / ヒラギノ明朝（日本語明朝体） |

### 処理フロー（3フェーズ）

```
フェーズ1: リンク収集
  └─ メインページから「編」リンクを取得
       └─ 各編ページから「章」リンクを取得
            └─ 各章ページから条例（reiki_honbun）リンクを取得

フェーズ2: PDF生成（Puppeteer）
  ├─ タイトルページ（000_title.pdf）
  ├─ 目次ページ（001_toc.pdf）
  └─ 各条例ページ（00002_〜.pdf）
       └─ 失敗時は最大3回リトライ（1秒間隔）

フェーズ3: PDF結合（pdf-lib）
  └─ 全PDFを1ファイルに結合 → reiki_fukuchiyama.pdf
```

### サーバー負荷軽減のための待機

- 編・章ページ取得後: 200ms 待機
- 各条例PDF生成後: 500ms 待機
- リトライ時: 1000ms 待機

---

## 6. 出力ファイル

```
Reiki/
├── output/
│   ├── pages/                    ← 各ページの個別PDFが保存される
│   │   ├── 000_title.pdf         ← タイトルページ
│   │   ├── 001_toc.pdf           ← 目次ページ
│   │   ├── 00002_〜.pdf          ← 各条例ページ（連番）
│   │   └── ...
│   └── reiki_fukuchiyama.pdf     ← 最終成果物（全ページ結合済み）
└── errors.log                    ← エラーログ（発生時のみ）
```

| ファイル | 説明 |
|----------|------|
| `output/reiki_fukuchiyama.pdf` | タイトル・目次・全条例を1つにまとめた完成PDF |
| `output/pages/*.pdf` | 各ページの個別PDF（中間ファイル） |
| `errors.log` | 取得・変換に失敗したURLとエラー内容の記録 |

---

## 7. エラー対応

### errors.log について

取得や PDF 変換に失敗した場合、プロジェクトルートの `errors.log` に記録されます。

```
[2025-10-01T00:00:00.000Z] https://www.city.fukuchiyama.lg.jp/.../xxx.html: エラーメッセージ
```

### 途中で中断した場合の再開方法

このツールは **再実行に対応** しています。

- `output/pages/` に既存の PDF ファイルが存在する場合は **スキップ（再生成しない）** されます。
- 中断した箇所から自動的に再開できます。

```bash
# 中断後、そのまま再実行するだけでOK
npm start
```

### 全件を最初からやり直す場合

```bash
# 中間ファイルをすべて削除してからやり直す
rm -rf output/
npm start
```
