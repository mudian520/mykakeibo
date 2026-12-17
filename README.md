# マイ家計簿

Googleアカウントでログインして使う、スマートフォン対応の家計簿アプリです。データは利用者本人のGoogleドライブに保存します。

- 公開ページ: https://mudian520.github.io/mykakeibo/
- プライバシーポリシー: https://mudian520.github.io/mykakeibo/privacy.html

## 機能

- 収入・支出の登録、編集、削除
- 月別・年別の集計とカテゴリ別支出
- 明細の検索
- 全明細のCSV出力
- カテゴリと支払方法の追加、並び替え、停止、再開
- 毎月の固定費・定期収入の登録、編集、削除と自動登録
- Googleアカウントの切り替え

## 構成

GitHub Pagesで公開する静的サイトです。サーバー（Google Apps Script）は使わず、ブラウザからGoogle Drive APIとGoogle Sheets APIを直接呼び出します。

| ファイル                       | 役割                                    |
| ------------------------------ | --------------------------------------- |
| `index.html`                   | 画面                                    |
| `privacy.html`                 | プライバシーポリシー                    |
| `style.css`                    | デザイン                                |
| `app.js`                       | 画面処理                                |
| `store.js`                     | Googleログイン、Drive・Sheetsの読み書き |
| `config.js`                    | OAuthクライアントID                     |
| `site.webmanifest` / `images/` | ホーム画面用の設定とアイコン            |
| `.github/workflows/pages.yml`  | 自動チェックと公開                      |

## データとログインの仕様

- 各利用者のGoogleドライブに、スプレッドシート「My Kakeibo」を作ります。2回目以降は同じシートを使います。
- シートは `Transactions`（明細）、`Categories`、`Recurring`（定期登録）、`Settings`、`Methods`（支払方法）の5つです。見出し行と列の順番は変えないでください。
- 要求する権限は `openid`、`email`、`drive.file` です。
- アクセストークンは約1時間有効で、ブラウザに保存します。期限内は自動でログインし、期限後はボタン操作が必要です。
- 定期登録は、ログイン時と画面の更新時に当月分を作成します。月末を超える日付は月末日にします。削除した当月分は再作成しません。
- 公開ページを知っていてGoogleアカウントがあれば誰でも利用できますが、データは利用者ごとに分かれます。

## セットアップ

1. Google Cloud Consoleでプロジェクトを作成します。
2. **Google Drive API** と **Google Sheets API** を有効にします。
3. OAuth同意画面を設定します。
   - プライバシーポリシーのURLに、上記の `privacy.html` を登録します。
   - 他の人も使う場合は、公開ステータスを「本番環境」にします。
4. OAuthクライアントID（ウェブアプリケーション）を作成し、承認済みのJavaScript生成元に `https://mudian520.github.io` を登録します。
5. `config.js` の `GOOGLE_CLIENT_ID` に設定します。
6. GitHubの Settings → Pages → Source を「GitHub Actions」にします。

## 公開

`main` にpushすると、JavaScriptの構文と参照ファイルを確認してから、GitHub Pagesに公開します。画面で使うファイルを追加した場合は、`pages.yml` の「公開ファイルをまとめる」にも追加してください。

## テスト項目

- 2つのアカウントで、それぞれ本人のドライブにシートが作られる
- 再ログインで同じシートが使われる
- 明細の登録・編集・削除、月次・年次集計、検索、CSV出力
- 定期登録が二重登録されず、削除した明細が復活しない
- プライバシーポリシーのページが開ける
