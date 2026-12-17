# マイ家計簿（GitHub Pages + Google Sheets）

公開URL: https://mudian520.github.io/mykakeibo/

## ファイル
- `index.html` / `style.css`：画面
- `app.js`：画面処理
- `store.js`：Googleログインと、Drive・Sheetsの読み書き
- `config.js`：Google OAuthクライアントID

## 仕様
- 各利用者の**本人のGoogleドライブ**にスプレッドシート「My Kakeibo」を作ります。開発者は他の利用者のデータを見られません。
- 権限は `drive.file`（このアプリが作ったファイルのみ）とメールアドレスです。
- サーバー（GAS）は使いません。
- アクセストークンは約1時間有効で、ブラウザに保存します。期限内は自動でログインし、期限後はボタン操作が必要です。共用端末では使用後にログアウトしてください。
- 定期登録は、ログイン時と画面更新時に当月分を作成します。

## 設定
1. Google Cloud Consoleでプロジェクトを作成します。
2. **Google Drive API** と **Google Sheets API** を有効にします。
3. OAuth同意画面を設定し、他の人も使う場合は「本番環境」に公開します。
4. OAuthクライアントID（ウェブアプリケーション）を作成し、承認済みのJavaScript生成元に `https://mudian520.github.io` を登録します。
5. `config.js` にクライアントIDを設定します。
6. GitHubの Settings → Pages → Source を「GitHub Actions」にして、`main` にpushします。

## テスト項目
- 2つのアカウントで、それぞれ本人のドライブにシートが作られる
- 再ログインで同じシートが使われる
- 明細の登録・編集・削除、月次/年次集計、検索、CSV出力
- 定期登録の二重登録がないこと、削除した明細が復活しないこと
