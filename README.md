# マイ家計簿（GitHub Pages + Google Apps Script + Google Sheets）

## ファイル
- `index.html`：画面構成
- `style.css`：スマートフォン対応デザイン
- `app.js`：画面処理・Googleログイン・API通信
- `config.js`：Google OAuthクライアントIDとGAS URL
- `Code.gs`：GASバックエンド

## 重要な仕様・注意
- Googleアカウントでログインします。
- 初回ログイン時に、GAS実行者のGoogle Driveにユーザー専用スプレッドシートを自動作成します。
- ユーザーの識別にはGoogle IDトークン内の`sub`を使います。ブラウザからユーザーIDやスプレッドシートIDを指定する設計ではありません。
- IDトークンはサーバー側でGoogleのtokeninfoエンドポイントに照会し、audience・issuer・有効期限・メール確認状態を検証します。
- GASのScript Propertiesに`Google sub → Spreadsheet ID`を保存します。
- データをユーザー自身のDriveに作る方式ではなく、GAS所有者のDriveに保存し、GAS API経由で本人のデータだけを操作します。
- GAS Webアプリは「自分として実行」「全員（Anyone）」で公開します。公開URLを知っているだけではデータを取得できず、有効なGoogle IDトークンが必要です。
- これは小規模な個人利用を想定した実装です。機密性・可用性が高い用途では、Cloud Run等の認証基盤を使った構成と第三者セキュリティレビューを推奨します。
- Google tokeninfoへの問い合わせを毎回行うため、利用頻度が非常に高い場合はキャッシュや専用認証基盤を検討してください。
- スプレッドシートの所有者（GASをデプロイしたGoogleアカウント）は全利用者のファイルにアクセスできます。
- 現状はカテゴリの停止/再開、明細の追加・編集・削除、月次/年次集計、検索、CSV出力、毎月の定期登録に対応しています。
- 定期登録はユーザーがログインしてホームを読み込んだ時に当月分を作成します。月末を超える日付は月末日に補正します。

---

## 1. Google Cloud設定

1. Google Cloud Consoleでプロジェクトを作成します。
2. 「APIとサービス」→「OAuth同意画面」を設定します。
   - 外部利用の場合、アプリの公開範囲やテストユーザー設定を確認してください。
   - 本番利用する場合は必要な公開設定・確認手続きを行ってください。
3. 「認証情報」→「認証情報を作成」→「OAuthクライアントID」→「ウェブアプリケーション」を作成します。
4. 承認済みのJavaScript生成元にGitHub PagesのURLを登録します。
   - 例：`https://<GitHubユーザー名>.github.io`
   - カスタムドメインを使う場合はそのドメインも追加します。
5. 発行されたクライアントIDを控えます。

## 2. Google Apps Script設定

1. `script.google.com`で新しいプロジェクトを作成します。
2. `Code.gs`の内容を貼り付けます。
3. `CONFIG.GOOGLE_CLIENT_ID`を上記OAuthクライアントIDに置き換えます。
4. プロジェクトのタイムゾーンを`Asia/Tokyo`にします。
5. 「デプロイ」→「新しいデプロイ」→種類「ウェブアプリ」
   - 次のユーザーとして実行：自分
   - アクセスできるユーザー：全員（Anyone）
6. デプロイして、末尾が`/exec`のURLをコピーします。
7. 初回はスプレッドシート作成等の権限を承認します。

## 3. フロントエンド設定

`config.js`を編集します。

```js
window.APP_CONFIG = {
  GOOGLE_CLIENT_ID: "発行されたOAuthクライアントID",
  GAS_WEB_APP_URL: "https://script.google.com/macros/s/デプロイID/exec"
};
```

`config.js`のクライアントIDと、`Code.gs`のクライアントIDは必ず同じ値にしてください。

## 4. GitHub Pages公開

1. GitHubで新しいPublicリポジトリを作成します（例：`my-kakeibo`）。
2. `index.html`、`style.css`、`app.js`、`config.js`をリポジトリ直下にアップロードします。
3. リポジトリのSettings → Pagesを開きます。
4. Build and deploymentでDeploy from a branchを選び、`main` / `/(root)`を指定して保存します。
5. 表示されたGitHub Pages URLにアクセスします。
6. Googleログインを行い、初回アクセスで専用スプレッドシートが作成されることを確認します。

## 5. GASコードを変更した場合

Apps Scriptの「デプロイ」→「デプロイを管理」→編集（鉛筆）→バージョン「新バージョン」→デプロイを実行してください。既存デプロイを更新すれば、フロント側のURLを変えずに利用できます。

## 6. テスト項目

- 異なるGoogleアカウント2つでログインし、それぞれ別のスプレッドシートが作られる
- Aアカウントで登録した明細がBアカウントに表示されない
- 収入/支出の登録、編集、削除
- 月別/年別の集計
- 検索、CSV出力
- 定期登録の当月初回生成と二重登録防止
- カテゴリ停止後、入力候補から外れること

## 7. 補足
GAS WebアプリとGitHub Pagesは異なるオリジンです。この実装は通常の`fetch()`によるCORS通信を使わず、フォームPOSTを非表示iframeへ送り、GASのHTML応答からnonce付き`postMessage`で結果を受け取ります。GASの公開URLやGoogle OAuth設定が誤っている場合は通信できません。
