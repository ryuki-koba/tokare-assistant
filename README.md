# トーカレアシスタント

トーカレ(東カレデート)のウェブ版に、AI の返信案・自動いいね・成績ページなどを足すツールです。
iPhone / Android / パソコンで使えます。動かすのはクラウド(GitHub・Cloudflare)なので、パソコンの電源は不要です。

## できること

| 画面 | 機能 |
|---|---|
| メッセージ一覧 | 🔔 返信待ちだけ表示 / 🆕 新マッチ(1通目の案を先に用意) / 📅 候補日 / 🧠 ナレッジ / 📊 成績 / AI オン・オフ |
| トーク | ✨ 返信案(あなたの文体・相手のプロフィール・空いている日から作成) |
| 探す | ❤️ 自動いいね(条件・除外ワード・AI 相性・メッセージ付き)/ 🌙 毎晩クラウドで自動いいね |
| いいね(相手から) | 💌 いいね返し |
| 足あと | 👣 足あと返し |

## 導入(15分)

### 0. 申し込む(月額 5,000円・note のメンバーシップ)

[お申し込みページ](https://toukare-bot.toukare-assist.workers.dev/lic/apply) から、名前とメールを入れると **3日間無料のライセンスキー** がその場で出ます。
続ける場合は note のメンバーシップに入り、限定記事の「今月の合言葉」を入れると1か月延びます(トーカレの画面に入力欄が出ます)。

### 1. 3つのキーを用意する

| 名前 | 取り方 |
|---|---|
| Claude の API キー | [console.anthropic.com](https://console.anthropic.com/settings/keys) →「Create Key」(クレジットのチャージが必要) |
| Cloudflare のトークン | [dash.cloudflare.com](https://dash.cloudflare.com/profile/api-tokens) に無料登録 →「Create Token」→「Edit Cloudflare Workers」の「Use template」→ そのまま「Continue」→「Create Token」 |
| Gmail のアプリパスワード | [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords)(2段階認証をオンにしておく)→ 名前は何でもよい →「作成」 |

> トーカレに登録しているメールアドレスが **Gmail** である必要があります(ログインの認証コードを自動で読むため)。

### 2. GitHub に自分用のコピーを作る

このページ右上の **Use this template** → **Create a new repository** → **Private** を選んで作成。

### 3. 設定を1つだけ登録する

作ったリポジトリの **Settings → Secrets and variables → Actions → New repository secret**

- Name: `CONFIG`
- Secret: 下をコピーして、`=` の右側を自分の値に書き換えて貼る

```
TOUKARE_EMAIL=トーカレのメールアドレス(Gmail)
GMAIL_APP_PASSWORD=アプリパスワード(16文字)
ANTHROPIC_API_KEY=sk-ant-...
CLOUDFLARE_API_TOKEN=...
LICENSE_KEY=メールで届いたライセンスキー
GOOGLE_CALENDAR_ICS=(なくてもOK)Googleカレンダーの「iCal形式の非公開URL」
```

### 4. セットアップを押す

**Actions** タブ →(初回は緑のボタンで有効化)→ 左の **セットアップ** → **Run workflow** → 緑の **Run workflow**。

5分ほどで終わり、結果画面に **「導入ページを開く」** が出ます。

### 5. スマホに入れる

導入ページをスマホで開くと、機種に合わせた手順(3〜4ステップ)が出ます。パソコンで開いた場合は QR コードを読み取ってください。

- iPhone: Safari + 無料アプリ「Userscripts」
- Android: Firefox + 拡張機能「Tampermonkey」
- パソコン: Chrome / Edge / Firefox + 拡張機能「Tampermonkey」

以上で完了です。アップデートは自動で届きます。

---

## よくある質問

- **料金は？** 月額 5,000円(note のメンバーシップ)。申し込みから3日間は無料でお試しできます(1人1回)。ほかに Claude の API 代(返信案1回で数円ほど)。GitHub・Cloudflare は無料枠で動きます。
- **継続するには？** 期限の3日前からトーカレの画面に入力欄が出ます。メンバーシップ限定記事の「今月の合言葉」を入れると1か月延びます。
- **何も表示されない** → トーカレのページを再読み込み。iPhone は「設定 → アプリ → Safari → 機能拡張 → Userscripts」で許可されているか確認。
- **セットアップが赤くなった** → 失敗したステップを開くと、何が足りないか日本語で出ます。CONFIG を直して、もう一度 Run workflow。
- **リンクをなくした** → もう一度「セットアップ」を実行すると、結果画面に同じリンクが出ます。
- **Googleカレンダーの URL**: カレンダーの「設定と共有」→「カレンダーの統合」→「iCal 形式の非公開アドレス」。入れると、空いている日を候補日として返信案に入れます。
- **LINE でも使いたい**(任意): CONFIG に `LINE_CHANNEL_SECRET=` と `LINE_CHANNEL_TOKEN=` を足してセットアップし直すと、結果画面に出る Webhook URL を LINE Developers に登録できます。

## 注意

- 自動操作はトーカレの利用規約に触れる可能性があり、**アカウント停止のリスク**があります。自動いいねは少ない人数から試してください。
- 返信案は送る前に必ず自分で確認してください。送信は自動では行いません。
- 導入ページのリンクはあなた専用です。他の人に渡さないでください。
