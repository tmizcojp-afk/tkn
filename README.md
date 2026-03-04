# 宅建 一問一答 AI学習サイト（MVP）

Cloudflare Pages + Workers + D1 を使った宅建試験対策一問一答サイト。

## フォルダ構成

```
takken/
├── apps/
│   ├── api/                  # Cloudflare Workers (API)
│   │   ├── wrangler.toml
│   │   └── src/
│   │       └── index.js
│   └── web/                  # Cloudflare Pages (Frontend)
│       ├── index.html
│       ├── style.css
│       └── app.js
└── db/
    ├── schema.sql            # テーブル定義
    └── seed.sql              # サンプルデータ 10問
```

---

## ローカル開発手順

### 1. 前提条件

```bash
npm install -g wrangler
wrangler login
```

### 2. D1 データベース作成

```bash
wrangler d1 create takken
```

出力される `database_id` を `apps/api/wrangler.toml` にセット。

### 3. スキーマ & シード投入

```bash
cd apps/api
wrangler d1 execute takken --local --file=../../db/schema.sql
wrangler d1 execute takken --local --file=../../db/seed.sql
```

### 4. Workers ローカル起動

```bash
cd apps/api
wrangler dev
```

デフォルトで `http://localhost:8787` で起動。

### 5. フロントエンド確認

`apps/web/app.js` の `API_BASE` をローカルの Workers URL に変更：

```js
const API_BASE = 'http://localhost:8787/api';
```

`apps/web/index.html` をブラウザで直接開くか、任意の静的サーバーで配信：

```bash
cd apps/web
npx -y serve .
```

---

## 本番デプロイ手順

### 1. D1 本番データベースにスキーマ & シード投入

```bash
cd apps/api
wrangler d1 execute takken --remote --file=../../db/schema.sql
wrangler d1 execute takken --remote --file=../../db/seed.sql
```

### 2. Workers デプロイ

```bash
cd apps/api
wrangler deploy
```

デプロイ後の URL 例: `https://takken-api.<your-subdomain>.workers.dev`

### 3. Pages デプロイ（GitHub 連携）

1. GitHub にリポジトリを push
2. Cloudflare Dashboard → Pages → 新規プロジェクト作成
3. リポジトリ連携 → ビルド設定：
   - **ビルドコマンド**: （空 — ビルド不要）
   - **出力ディレクトリ**: `apps/web`
4. デプロイ実行

### 4. フロントエンドの API_BASE を本番 URL に変更

`apps/web/app.js`:

```js
const API_BASE = 'https://takken-api.<your-subdomain>.workers.dev/api';
```

> **ヒント**: 同一ドメインにしたい場合、Pages の Functions 機能や  
> Workers Routes を使って `/api/*` をプロキシすることも可能です。

---

## API エンドポイント一覧

| メソッド | パス | 説明 |
|---|---|---|
| POST | `/api/auth/anonymous` | 匿名ユーザー作成 |
| GET  | `/api/question/next?topic=xxx` | 次の問題取得 |
| POST | `/api/answer` | 回答送信 |
| GET  | `/api/stats/summary` | 分野別統計取得 |
