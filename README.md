# RogueLite Card Game Engine & Editor

Slay the Spire 型のデッキ構築ローグライトを、**データとアセットの差し替えだけで作り変えられる**ゲームエンジンと、そのための**エディター**です。

- ゲーム: スマホ縦持ち・フロントビュー。GitHub Pages でそのまま遊べる
- エディター: PC のブラウザで、カード・敵・状態・レリック・主人公・文言・画像・音・UI・画面配置をすべて編集。編集中の内容をそのままプレイテスト
- Python 不要。必要なのは Node.js 22 以上だけ

| | URL（GitHub Pages） |
| --- | --- |
| ゲーム | `https://pippiniden.github.io/RogueLite-Card-Game-Engine-Editor/` |
| エディター | `https://pippiniden.github.io/RogueLite-Card-Game-Engine-Editor/editor.html` |

## 動かす

Windows なら、ダブルクリックするだけで起動できます（初回と依存の更新時は `npm install` も自動）。

- `start-game.bat` … ゲームを開く
- `start-editor.bat` … エディターを開く
- `start-cards.bat` … 全カードの一覧（開発者用）を開く

サーバーがもう動いていればブラウザを開くだけです。止めるには起動時に出たウィンドウを閉じます。Windows 以外は `npm start`（エディターは `npm start -- editor`）。

別のフォルダにある同じエンジンのサーバーが動いていても、取り違えず次のポート（5174 など）で起動します。

手で動かす場合:

```bash
npm install
npm run dev      # ゲーム http://localhost:5173/  エディター http://localhost:5173/editor.html
npm test         # 戦闘の仕組みの自動テスト
npm run check    # データの参照切れ・式の誤り・画像の欠け・画面配置の問題を調べる
npm run sim      # ボットに300ラン遊ばせて勝率などを出す（runs=1000 char=thief bot=greedy|oracle|honest build=auto seed=1000 workers=12 asc=0 で指定。出自があるパックでは origin=<ID> も。ビルド計画は tools/sim/builds.json）
npm run sim:ab   # save=<名前> を付けて回した2つのシミュを、同じシードのランどうしで比べる（a=old b=new。勝率と幕ごとの突破率の差と誤差）
npm run sim:enc  # 決めたデッキで遭遇（ボス等）を何百回も戦わせる（char=thief deck="blade_dance*2,envenom+" pool=boss bot=honest asc=0）
npm run sim:ideas  # 完成形デッキの案（tools/sim/ideas.json）を各幕のエリート・ボスと戦わせ、学習モデルが同じ枚数・同じレア度構成で一番高く評価するデッキと比べる（char=thief asc=10）
npm run sim:ask -- me=1  # 戦闘はボット、道・カード・ショップなどは自分で番号を選んで1ラン遊ぶ（char=thief seed=5001 も指定できる。q で中断、同じ name= で再開）。AIに答えさせるときは tools/sim/ask.ts の冒頭を参照。記録は sim-out/ask/
npm run sim:relics # レリックの価値を戦闘で測る（char=thief decks=10。先に sim:train が要る）。sim の rules=relic が使う
npm run sim:tier   # カードのTier表。学習で使った良いデッキに1枚足して、戦果の伸びを測る（char=thief decks=16 asc=10。先に sim:train が要る）
npm run sim:cards / sim:pairs / sim:decks / sim:train  # カードの価値・相性・最良デッキ・デッキモデルの学習（docs/sim-design.md §10）
npm start -- cards  # 全カードを1ページで見る開発者用の一覧（start-cards.bat でも開く。公開するビルドには入らない）
npm run docs     # docs/reference.md（データリファレンス）を作り直す
npm run build    # dist/ に公開用ファイルを作る
```

同じ Wi-Fi のスマホから `npm run dev` の Network の URL を開けば実機で遊べます。

### プレイ記録を書き出す

結果画面（クリアでも敗北でも）で主人公の顔を続けて7回タップすると、そのランの記録を JSON で保存・コピーできます。使ったカードと対象・手札・敵の予告・ポーション・ターン終了といった戦闘の行動と、道・報酬・ショップ・イベントで出た候補と選んだものが入ります。記録は端末の中だけに残り、次のランを始めると作り直されます。結果画面を離れると書き出せません。
戦闘は開始時の条件と操作から同じ流れを再現できます（`src/game/playlog.ts` の `replayBattle`。カードや敵のデータを変えた後は、合わないところで止まります）。

## GitHub Pages で公開する

1. リポジトリの **Settings → Pages → Source** を「**GitHub Actions**」にする
2. `main` に push するたびに `.github/workflows/deploy.yml` が `check` → `build` → 公開まで行う

相対パスでビルドしているので、どのリポジトリ名・サブパスでも動きます。

## エディター

`editor.html` を開くと、サイトに置かれた packs を読み込んで編集できます。

| 操作 | |
| --- | --- |
| **開く…** | フォルダ（このリポジトリか `public/packs`）・zip・サイトの packs から読み込む |
| **保存** | フォルダを開いていればそこへ直接書き込む（Chrome / Edge）。それ以外は zip で書き出す |
| **zipで書き出し** | `packs.zip` を作る。展開して `public/packs/` に上書きすれば反映 |
| **CSV…** | カード・レリックなどを CSV に書き出す（各一覧の「CSV」からも）。含める列、主人公（「その主人公専用だけ」も）、種類・レアリティ、パックで絞れる。「出る主人公」「専用の主人公」「説明文（自動生成）」の列も選べる。「表としてコピー」で表計算ソフトにそのまま貼れる |
| **▶ プレイテスト** | 右に本物のゲームを開く。**保存前の編集もそのまま反映**。タイトルから／主人公を選んで冒険／遭遇を選んで戦闘／イベント／ショップ／第N幕から |
| 元に戻す・やり直す | Ctrl+Z / Ctrl+Shift+Z。保存は Ctrl+S |

| 画面 | 編集できるもの |
| --- | --- |
| カード | コスト・種類・レアリティ・キーワード・**効果の組み合わせ**・強化後・変数・使用条件・手札にある間の効果。説明文は効果から自動生成（手書きも可）。プレビューと「戦闘テスト」 |
| 状態 | バフ・デバフ。重なり方・減り方・数値補正・トリガー・旗（ブロック維持・ドロー不可など）・アイコン |
| レリック | 補正・トリガー・入手時の効果（イベントと同じ効果）・ショップの値引き・出現する主人公 |
| ポーション | 戦闘での効果・戦闘の外での効果・対象（敵1体なら投げる）・レアリティ・アイコン。「このポーションで戦闘テスト」 |
| イベント | 「？」マスの出来事。絵・ページ・選択肢（表示条件／選べる条件）・起きること・変数・出る階と主人公。スマホと同じ見た目のプレビューと「このイベントを試す」 |
| 敵 / 遭遇 | 行動・AI（順番／重み付き・条件付き）・大きさ・演出と音・最初の状態 / 敵の組み合わせ・出現階層・背景・音楽 |
| 主人公 | HP・エネルギー・初期デッキ・レリック・表情ごとの顔・選択画面の絵・報酬の候補（cardPools） |
| ルール | 手札上限・マップ（マスの出やすさ・出る階・「？」の中身）・報酬・**ショップ（品数・値段・セール・カード削除）**・焚き火・**幕（名前・マップ・幕の間の回復・幕ごとの背景と音楽）**・**ポーション（枠・出る確率・値段）**・敵の陣形と大きさ |
| 演出 / 見た目・UIスキン / サウンド / 素材 | 演出プリセット / 色・フォント・背景・**UIの画像スキン** / 効果音と音楽 / 画像と音の差し替え（規格チェック付き） |
| CSS | パックの追加CSS。**読み込み・書き出し**、部品ごとの説明、ルールの確認、説明つきのひな形、**LLM への依頼文のコピー** |
| 文言 / 画面配置 | UI の固定メッセージ・キーワード説明・効果の説明文テンプレート / QLAYOUT の配置とスキンの割り当て |
| プラグイン / パック / 検証 | 効果を JavaScript で追加 / 上書き用パックの作成 / `npm run check` と同じ検査 |

## ゲームを変える

内容はすべて `public/packs/` にあります。ビルドし直す必要はありません。

```
public/packs/
  index.json          読み込むパックの順番。後のパックが同じIDを上書きする
  base/               基本パック
    pack.json         このパックのファイル一覧・プラグイン
    cards.json  statuses.json  relics.json  enemies.json  encounters.json  characters.json  origins.json（任意）  events.json  potions.json
    rules.json  vfx.json  theme.json  audio.json  text.ja.json  layout.qlayout
    assets/manifest.json   画像・音の論理キー → ファイル
    plugins/          追加の効果（JavaScript）
    styles/custom.css 追加のCSS（説明つきのひな形。docs/css-guide.md）
  skin-demo/          UIを画像スキンにする見本（任意）
```

### カードは「数値 × 効果」の組み合わせ

```json
{ "id": "twin_slash", "name": "二連斬", "type": "attack", "cost": 1, "target": "enemy",
  "effects": [{ "op": "damage", "amount": 5, "times": 2 }],
  "upgrade": { "effects": [{ "op": "damage", "amount": 7, "times": 2 }] } }
```

- 数値には式も書けます: `"amount": "self.block"`、`"times": "X"`、`"amount": "6 + card.growth"`
- 戦闘の組み込みの効果は 21 種（ダメージ・ブロック・状態付与・カード移動・コスト変更・繰り返し・条件分岐など）。一覧は **[docs/reference.md](docs/reference.md)**
- 状態（筋力・敏捷・脆弱・弱体・衰弱・毒・棘・金属化・人工物・霊体化・不壊・儀式・バリケード・拘束 など 60 種）は `statuses.json` のデータで、数値補正とトリガーの組み合わせでできています。新しい状態もデータだけで作れます

### ショップとイベント

マップには **ショップ** と **「？」マス** が出ます（出やすさは `rules.json → map.weights`、出る最初の階は `map.minFloor`）。

- **ショップ**: この主人公のカード5枚＋共通カード2枚（1枚はセール）、レリック3つ、カード削除（使うたびに値上がり）。数と値段は `rules.json → shop`。レアリティ「ショップ」のレリックはここにだけ並び、`shop.discount`（値引き）や `shop.removalPrice`（削除料金）でショップを変えられます。
  スマホ向けに、品物は「カード」「レリック・サービス」のタブに分け、タップすると確認シート（大きな表示と購入ボタン）が出てから買う作りです。
- **「？」マス**: 入った時に `rules.json → unknown` の比でイベント・戦闘・ショップ・宝箱に分かれます。イベントは `events.json` に、ページと選択肢として書きます。

```json
{ "id": "ev_spring", "name": "澄んだ泉", "art": "event.spring",
  "pages": {
    "start": { "text": "回廊の割れ目から湧き出す泉。", "options": [
      { "label": "水を飲む", "effects": [{ "op": "heal", "amount": "floor(maxHp * 0.3)" }], "next": "drank" },
      { "label": "カードを一枚沈める", "enableIf": "deck > 5", "disabledText": "デッキが少なすぎる", "effects": [{ "op": "removeCards", "count": 1 }], "next": "sank" },
      { "label": "立ち去る" } ] },
    "drank": { "text": "疲れが抜けていく。", "options": [] },
    "sank":  { "text": "足取りが軽い。", "options": [] } } }
```

選択肢の下の小さな説明（「HPを21回復」など）は効果から自動で作られます。使える効果（ゴールド・HP・カードを選んで取り除く／強化／変化・カードを見せて選ばせる・レリック・確率で・戦闘を始める・ページへ進む など）は [docs/reference.md](docs/reference.md#冒険の効果イベントレリックを拾った時) にあります。

### ポーション

戦闘で1回使える道具です。上部の枠（最初は3つ）をタップすると説明と「使う」「捨てる」が出ます。敵1体に投げるものは、敵が2体以上いれば敵をタップして選びます。
`mapEffects` を書いたもの（癒やしの薬・果実の汁）はマップやショップでも使えます。

- 手に入る所: 戦闘の報酬（出る確率は出るたびに下がり、出ないと上がる）、ショップ（3つ）、イベント（効果 `gainPotion`）
- 数値は `rules.json → potions`（枠・確率・レアリティ比・値段）、主人公ごとの枠は `characters.json → potionSlots`
- レリックは `potionUsed`（ポーションを使った時）で反応でき、`addPotionSlots` で枠を増やせます

**何度か使えて消えない道具**は、レリックに `use` を書きます。戦闘画面の部品 `player.relicUses`（基本の配置では顔の下）に残りの回数が印で並び、タップすると確認が出て「使う」で効果が働きます。`use.options` に `{ label, icon, effects }` を並べると、使うたびに1つ選ばせます（部品 `relicUse.options`）。画面配置でこの部品の高さを 40 以上にすると、名前と残りの印の付いたボタンになります。

```json
"use": { "effects": [{ "op": "gainEnergy", "amount": 3 }], "charges": 3 }
```

- `charges`: 使える回数。`per` が `"battle"` なら戦闘ごとに戻り、書かなければ冒険の間ずっと数えます（使った回数は冒険の記録 `relicUses` に残ります）
- `when`: 使える条件の式（例 `"turn == 1"`）。敵1体に向けた効果は生きている先頭の敵に働きます
- `stages`: 回数ごとの絵（素材のキーを回数だけ）。重ねて1つの紋として表示し、使った分を最初のものから暗くします。書かなければアイコンの横に印が並びます
- 失わせたくないものは `"keep": true`（レリックを失う効果やイベントの交換で消えない）

### 複数の幕

`rules.json → acts` に幕を並べると、ボスを倒すたびに次の幕へ進みます（最後の幕のボスでクリア）。基本パックは2幕です。

```json
"acts": [
  { "name": "第一幕 灯火の回廊" },
  { "name": "第二幕 沈んだ大書庫", "healPercent": 75, "map": { "floors": 12 }, "backgrounds": { "MAP": "bg.act2" }, "bgm": { "battle": "bgm.act2" } }
]
```

- 遭遇とイベントは `"acts": [2]` で出る幕を選びます（書かなければすべての幕）
- 幕の途中のボスを倒すと、ゴールド・レアカードに加えて、**ボスのレリック（レアリティ boss）を3つから1つ**選べます
- 次の幕に入る時、失ったHPの `healPercent`%（既定100）を回復します。画面の階層は「2-5階」のように出ます
- `"when": "relic.key_a == 1 && …"` を書いた幕は、条件を満たした時だけ進めます。満たさなければ、その前の幕のボスでクリアです（Slay the Spire の第4幕と鍵）
- `"map": { "layout": ["rest", "shop", { "type": "elite", "encounter": "e4_x" }] }` で、決まった並びの1本道の地図になります（最後にボス）

鍵に当たるレリックは `rules.json → keys` で配れます（持っていない間だけ出ます）。

```json
"keys": {
  "elite": { "relic": "key_a", "buffs": [{ "strength": 3 }, { "metallicize": 6 }] },
  "treasure": "key_b"
}
```

- `elite`: 地図のエリート1つが鍵を持ち、地図に印が付きます。その敵は `buffs` のどれか1つで強くなっていて、倒すと報酬に鍵が加わります
- `treasure`: 宝箱で、中のレリックの代わりに鍵を取れます
- 休憩所で取らせる鍵は `rules.json → rest.actions`（`"when": "relic.key_c == 0"` と `gainRelic`）で作ります

### 見た目を CSS で変える

色とフォント（theme.json）や画像の枠（skins）で足りない所は、パックの CSS で変えます。エディターの「CSS」で編集・読み込み・書き出しができ、
**部品ごとの説明**と**守るルール**（位置と大きさは画面配置で決める、外のファイルを読まない など）が付いています。
書き出した .css ファイルの冒頭にもルールが入るので、LLM に渡しても崩れにくくなっています。→ **[docs/css-guide.md](docs/css-guide.md)**

### 自分で新しい効果を足す（プラグイン）

組み合わせで足りなければ JavaScript を1ファイル書きます。戦闘の効果もイベントの効果も足せて、エディターのメニューにそのまま出ます。→ **[docs/plugins.md](docs/plugins.md)**

### 主人公を増やす

`characters.json` に1人足すだけです。2人以上になるとタイトルの次に**主人公選択画面**が自動で出ます。

1. エディターの「主人公」→「＋ 新規」（または `characters.json` に追記）
2. 専用カードには `"pools": ["自分のプール名"]` を付け、主人公の `cardPools` に同じ名前を書く（共通カードは `colorless`）
3. 専用レリックも同じく `pools` で指定。`locked: true` にすると選択画面に出さない
4. 主人公ごとの音楽は `"bgm": { "MAP": "bgm.キー", "battle": "…", "elite": "…", "boss": "…" }`（場面は `audio.json` の `bgm` と同じ）。その主人公で遊んでいる間だけ、幕・地域の音楽の代わりに流れる。書いていない場面は幕の音楽のまま。遭遇ごとの音楽があればそちらが優先

### 主人公の前に選ぶもの（出自）を足す

`origins.json`（`pack.json` の `files.origins`）に並べると、タイトルの次に**出自の選択画面**（画面 `ORIGINSELECT`）が出て、そのあとで主人公を選びます。

- 出自が持つのは最初のレリック（`relics`）だけです。主人公のレリックに足されます。効果はレリックの仕組みで作ります（レアリティを `special` にすると報酬に出ません。`"keep": true` で失わなくなります）
- `chars` に主人公の ID を書くと、その主人公とだけ組めます（空なら全員）
- 絵は `art`（論理キー）。10人くらいまでなら選択画面の一覧に2段で収まります
- レリックの `onBattleWon`（戦闘に勝った時の冒険の効果）と、効果 `queueEvent`（報酬のあとでイベントを始める）・`gainBattleStatus`（以後の戦闘の開始時に状態を得る）・`setCounter` / `addCounter`（冒険の間ずっと覚えておく数）を組み合わせると、「各幕で最初のエリートを倒したら、筋力か敏捷を選んで上げる」のような育つ効果も作れます。

### 画像・UI・音

- 画像はすべて**論理キー**で呼ばれ、`assets/manifest.json` の右側を変えるだけで差し替わります。無いキーは仮の絵になります
- **UI（窓枠・ボタン・カード枠など）は、画像が無ければ CSS、あれば画像（9スライス）**で描かれます
- 作る画像のサイズ・形式・余白の決まりは **[docs/asset-spec.md](docs/asset-spec.md)**
- スキンの見本はゲームの URL に `?packs=base,skin-demo` を付けると試せます
- 起動したときに作者ロゴや注意書きを順に出すには `rules.json → ui.splash`（`screens` に画像のキー・出す時間・背景、`loadingMs` に読み込み画面を出しておく時間、`prologue` にタイトルの前に1行ずつ出す語り）。タップで次へ飛ばせます。URL に `?nosplash` を付けると出しません
- 負けた時の結果画面だけ背景を変えるには `theme.json → backgrounds → DEFEAT`
- クリアした時に一枚絵を見せるには、主人公の `endingArt`（780×1688）。先に絵だけが出て、タップか数秒で薄いグレーと結果が重なる。画面配置では `show="endingArt"`（絵だけの間）・`show="result"`（結果が出ている間）で出し分ける
- 幕に入る前に語りを1行ずつ出すには `rules.json → acts[].prologues`（1つの候補が文の配列。候補をいくつか書くと、冒険ごとにシードで1つ選ばれる）。背景の絵は幕の `backgrounds.PROLOGUE`。1回目のタップで全部出し、2回目で閉じる
- タップした所に光る図形を飛び散らせるには `rules.json → ui.tapFx`（`true` か、数・大きさ・色・向きなどの値）

### このエンジンで自分のゲームを公開する

`public/packs/index.json` の `id` を、ゲームごとの名前に変えてください。セーブデータ・ミュート設定・画面配置の一時上書きの保存先がこの名前で分かれ、同じドメイン（`<user>.github.io`）に複数のゲームを置いても混ざりません。公開後に変えると、それまでのセーブは読まれなくなります。

```json
{ "id": "my_game", "packs": ["base", "my_game"] }
```

ゲームのリポジトリは、このリポジトリを clone し、リモート名を `upstream` に変えて作ります。

```bash
git clone <エンジンの URL> MyGame
cd MyGame
git remote rename origin upstream
git remote set-url --push upstream DISABLED   # エンジン側へ誤って push しないように
git remote add origin <ゲームの URL>
git push -u origin main
```

エンジンの更新は、ゲーム側で作業をコミットしてから **`update-engine.bat`** をダブルクリックします（Windows 以外は `npm run update-engine`）。`upstream/main` を今のブランチにマージして、テスト・チェック・ビルドまで行います。push はしないので、結果を確かめてから `git push` してください。衝突や失敗の時は、直し方と取り消し方が表示されます。

### 別パックで上書きする

`public/packs/my_mod/pack.json` を作り `index.json` の `packs` に足すと、同じ ID の定義を置き換えます。`"$patch": true` で一部だけ変えられます。

```json
[{ "id": "strike", "$patch": true, "effects": [{ "op": "damage", "amount": 8 }] }]
```

## 画面配置ツールとの連携

画面の位置は `public/packs/base/layout.qlayout` にあり、画面配置ツール（QLAYOUT）と同じ形式・同じパーサで読んでいます。

- **ツール → ゲーム**: ツールの「テキストをコピー」→ エディターの「画面配置」に貼る（または `layout.qlayout` に保存）。スマホで試すだけならゲームの URL に `#dev` を付けて右上の「配置」から
- **ゲーム → ツール**: エディターの「画面配置」→ テキストをツールの「読み込み」へ
- `bind`（部品）・`on="tap: アクション(引数) → 遷移先"`・`show`（表示条件）・`skin`（UIスキン）が使えます。一覧は [docs/reference.md](docs/reference.md#画面部品アクション)

### スマホの画面いっぱいに出す仕組み（`shrink`）

画面配置は 390×844 で描きますが、スマホのブラウザはアドレスバーの分だけ縦が短く（iPhone 15 の Safari で約 660）、そのまま縮めると左右に余白ができます。そこで `src/game/fit.ts` が、横幅いっぱいになるまで画面の縦を詰めます。

- 上下の安全域（画面配置の `safe`）は、その端末で必要な分だけにする
- 要素の無いすき間（8px は残す）、`scroll="y"` の欄（半分まで）、`shrink="数"` を付けた要素（その px まで）を、縮められる量に応じて少しずつ縮める
- `shrink="0"` を付けた欄は縮めない。何も縮められない画面は、今までどおり全体を小さくして収める
- 絵や敵の場所のように、縮んでも困らない所に `shrink` を付ける。目安は、画面全体で合計 115px 縮められること（iPhone の Safari で横幅いっぱいになる量）

iPhone では Safari の共有ボタンから「ホーム画面に追加」すると、アドレスバーの無い全画面で遊べます（設定とアイコンは `public/app/`）。ただし、Safari で遊んだ時とは中断データや記録が別になります。

## 構成

```
src/engine/   ルールだけの純粋な TypeScript（DOM なし。Node でもブラウザでも動く）
  effects.ts    効果の登録表（エディターのフォームとチェッカーもここから作られる）
  combat.ts     戦闘。行動ごとに「フレーム」（イベント＋状態）を返す。選択は一時停止して待つ
  run.ts        冒険：マップ・報酬・焚き火    describe.ts  効果から説明文を自動生成
  run-effects.ts  戦闘の外の効果・ショップ・イベント・ポーション
  css-guide.ts    パックCSSのルール・部品の説明・チェック
  expr.ts       安全な式の計算               plugins.ts   プラグインの読み込み
  validate.ts   データの検査（CLI とエディター共通）
src/game/     スマホ画面（QLAYOUT の画面に bind 名で部品を差し込む。ショップ・イベントは run-screens.ts、画面の大きさ合わせは fit.ts）
src/editor/   エディター
tools/        test / check / sim / docs / 仮画像とスキン見本の生成
docs/         asset-spec.md（素材規格）・plugins.md・reference.md と css-guide.md（自動生成）
```
