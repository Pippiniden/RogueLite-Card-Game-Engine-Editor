# データリファレンス

> このファイルは `npm run docs`（tools/gen-reference.ts）が**コードの登録表から自動生成**しています。手で編集しないでください。

エディターのフォームに出る項目はすべてここにある名前の JSON として保存されます。

## 効果（effects）

カードの `effects`、敵の行動、状態・レリックの `triggers[].effects` に並べる部品です。

```json
{ "op": "damage", "amount": 6, "times": 2, "to": "target" }
```

- 数値の項目（num）には数値のほか**式**も書けます（例 `"X"`、`"self.block"`、`"stacks * 2"`）。
- `to` を省くと各効果の既定の受け手になります。

### 攻撃

#### `damage` — ダメージを与える

既定の受け手: `target`

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | ダメージ量 |
| `times` | num | `1` | 回数 |
| `kind` | enum | `"attack"` | 種類 `attack`=攻撃（筋力・弱体・脆弱が効く） / `raw`=そのまま（補正なし・ブロックは効く） |
| `strengthMul` | num | `1` | 筋力の倍率（3 にすると筋力が3倍で効く） |
| `to` | target |  | 対象 |

#### `loseHp` — HPを失う（ブロック無視）

既定の受け手: `self`

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | 量 |
| `to` | target |  | 対象 |

### 防御・回復

#### `block` — ブロックを得る

既定の受け手: `self`

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | ブロック量 |
| `raw` | bool | `false` | 敏捷・衰弱の影響を受けない |
| `to` | target |  | 対象 |

#### `multiplyBlock` — ブロックを倍にする

既定の受け手: `self`

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `factor` | num | `2` | 倍率 |
| `to` | target |  | 対象 |

#### `heal` — HPを回復

既定の受け手: `self`

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | 回復量 |
| `to` | target |  | 対象 |

### 状態

#### `applyStatus` — 状態を付与・増減

既定の受け手: （内容による）

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `status` * | status |  | 状態（$self = この状態自身（状態のトリガーの中で使う）） |
| `stacks` * | num |  | 量（マイナスで減らす） |
| `to` | target |  | 対象 |

#### `removeStatus` — 状態を消す

既定の受け手: `self`

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `status` * | status |  | 状態 |
| `to` | target |  | 対象 |

#### `removeDebuffs` — 弱体をすべて消す

既定の受け手: `self`

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `to` | target |  | 対象 |

#### `multiplyStatus` — 状態を倍にする

既定の受け手: `self`

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `status` * | status |  | 状態 |
| `factor` | num | `2` | 倍率 |
| `to` | target |  | 対象 |

### カード操作

#### `draw` — カードを引く

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `count` * | num |  | 枚数 |

#### `addCard` — カードを加える

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `card` * | cardOrSelf |  | カード（$self = このカードのコピー） |
| `pile` | enum | `"discard"` | 加える先 `hand`=手札 / `draw`=山札（ランダムな位置） / `drawTop`=山札の一番上 / `discard`=捨て札 |
| `count` | num | `1` | 枚数 |
| `upgraded` | bool | `false` | 強化済み |
| `free` | bool | `false` | このターンはコスト0 |

#### `moveCards` — カードを移す（廃棄・捨てる・戻す）

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `from` | enum | `"hand"` | 元 `hand`=手札 / `draw`=山札 / `discard`=捨て札 / `exhaust`=廃棄 |
| `dest` | enum | `"exhaust"` | 先 `hand`=手札 / `draw`=山札 / `discard`=捨て札 / `exhaust`=廃棄 / `drawTop`=山札の一番上 |
| `select` | enum | `"choose"` | 選び方 `choose`=プレイヤーが選ぶ / `random`=ランダム / `top`=上から / `all`=すべて |
| `count` | num | `1` | 枚数 |
| `filter` | enum | `""` | 種類 `""`=どれでも / `attack`=アタック / `skill`=スキル / `power`=パワー / `status`=状態異常 / `curse`=呪い |
| `tag` | string |  | タグ（このタグを持つカードだけ（空ならどれでも）） |
| `prompt` | string |  | 選ぶときの案内文（空なら自動） |
| `optional` | bool |  | 選ばなくてもよい（プレイヤーが選ぶ時、少なく選んだり選ばずに進んだりできる（空なら、手札以外から手札に加える時だけ選ばなくてよい。捨てる・廃棄など払う側の効果では付けない）） |

#### `upgradeCards` — カードを強化（この戦闘中）

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `pile` | enum | `"hand"` | 場所 `hand`=手札 / `draw`=山札 / `discard`=捨て札 / `all`=すべての山 |
| `select` | enum | `"choose"` | 選び方 `choose`=プレイヤーが選ぶ / `random`=ランダム / `top`=上から / `all`=すべて |
| `count` | num | `1` | 枚数 |
| `optional` | bool | `true` | 選ばなくてもよい（プレイヤーが選ぶ時、少なく選んだり選ばずに進んだりできる） |

#### `modifyCost` — コストを変える

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `which` | enum | `"this"` | どのカード `this`=このカード / `hand`=手札から選ぶ / `handAll`=手札すべて |
| `mode` | enum | `"add"` | 変え方 `add`=増減 / `set`=この値にする / `random`=0〜値のランダム |
| `value` * | num |  | 値 |
| `duration` | enum | `"combat"` | 期間 `turn`=このターン / `combat`=この戦闘中 |
| `select` | enum | `"choose"` | 選び方（手札から選ぶ時） `choose`=プレイヤーが選ぶ / `random`=ランダム / `top`=上から / `all`=すべて |
| `count` | num | `1` | 枚数（手札から選ぶ時） |
| `optional` | bool |  | 選ばなくてもよい（手札から選ぶ時、少なく選んだり選ばずに進んだりできる（空なら、コストを下げる時だけ選ばなくてよい）） |

#### `cardVar` — このカードの数値を変える

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `name` * | string |  | 変数名（式から card.名前 で読める） |
| `add` * | num |  | 増減 |

#### `playCard` — 手札のカードを使う（コストなし）

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `select` | enum | `"choose"` | 選び方 `choose`=プレイヤーが選ぶ / `random`=ランダム / `top`=上から / `all`=すべて |
| `count` | num | `1` | 枚数 |
| `filter` | enum | `""` | 種類 `""`=どれでも / `attack`=アタック / `skill`=スキル / `power`=パワー / `status`=状態異常 / `curse`=呪い |
| `keyword` | enum | `""` | キーワードで絞る `""`=どれでも / `retain`=保留 / `exhaust`=廃棄 / `ethereal`=エセリアル / `innate`=天賦 |
| `tag` | string |  | タグ（このタグを持つカードだけ（空ならどれでも）） |
| `optional` | bool | `true` | 選ばなくてもよい（プレイヤーが選ぶ時、少なく選んだり選ばずに進んだりできる） |

#### `addKeyword` — カードにキーワードを付ける（この戦闘中）

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `keyword` * | enum | `"retain"` | キーワード `retain`=保留 / `exhaust`=廃棄 / `ethereal`=エセリアル / `innate`=天賦 |
| `which` | enum | `"hand"` | どのカード `this`=このカード / `hand`=手札から選ぶ / `handAll`=手札すべて |
| `select` | enum | `"choose"` | 選び方（手札から選ぶ時） `choose`=プレイヤーが選ぶ / `random`=ランダム / `top`=上から / `all`=すべて |
| `count` | num | `1` | 枚数（手札から選ぶ時） |
| `optional` | bool | `true` | 選ばなくてもよい（手札から選ぶ時、少なく選んだり選ばずに進んだりできる） |
| `prompt` | string |  | 選ぶときの案内文（空なら「（キーワード）を付けるカードを選ぶ」） |

#### `discover` — 候補から1枚選んで加える

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `tag` * | string |  | 候補のタグ（このタグを持つカードから選ぶ） |
| `options` | num | `3` | 候補の数 |
| `pile` | enum | `"hand"` | 加える先 `hand`=手札 / `drawTop`=山札の一番上 / `discard`=捨て札 |
| `upgraded` | bool | `false` | 強化済み |
| `free` | bool | `false` | このターンはコスト0 |

#### `replayCard` — このカードをもう一度使う

既定の受け手: なし

### エネルギー

#### `gainEnergy` — エネルギーを得る

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | 量 |

### 冒険全体

#### `gainPotion` — ポーションを得る

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `potion` | potion |  | ポーション（空ならランダム） |
| `count` | num | `1` | 数 |

#### `gainGold` — ゴールドを得る

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | 量 |

#### `gainMaxHp` — 最大HPを増やす

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | 量 |

### オーブ

#### `channel` — オーブを生成する

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `orb` | orb |  | オーブ（空ならランダム（「ランダムに出ない」オーブを除く）） |
| `count` | num | `1` | 数 |

#### `evoke` — オーブを発動する

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `which` | enum | `"first"` | どのオーブ `first`=いちばん古い（左端）から / `last`=いちばん新しい（右端）から / `random`=ランダム / `all`=すべて |
| `count` | num | `1` | 数（「すべて」の時は使わない） |
| `times` | num | `1` | 1個あたりの発動回数（2 以上で同じオーブを続けて発動してから消す） |
| `orb` | orb |  | 種類で絞る（空ならどれでも） |

#### `orbPassive` — オーブの通常効果を起こす

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `which` | enum | `"first"` | どのオーブ `first`=いちばん古い（左端）から / `last`=いちばん新しい（右端）から / `random`=ランダム / `all`=すべて |
| `count` | num | `1` | 数（「すべて」の時は使わない） |
| `times` | num | `1` | 回数 |
| `orb` | orb |  | 種類で絞る（空ならどれでも） |

#### `orbSlots` — オーブの枠を増減する

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | 増減（マイナスで減らす（あふれたオーブは発動せずに消える）） |

#### `orbVar` — オーブの数値を変える

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `name` * | string |  | 変数名（式から orb.名前 で読める（初期値はオーブの「変数」）） |
| `add` * | num |  | 増減 |
| `which` | enum | `"this"` | どのオーブ `this`=このオーブ（オーブの効果の中） / `first`=いちばん古い（左端）から / `last`=いちばん新しい（右端）から / `random`=ランダム / `all`=すべて |
| `count` | num | `1` | 数（「すべて」「このオーブ」の時は使わない） |
| `orb` | orb |  | 種類で絞る（空ならどれでも） |

#### `removeOrb` — オーブを消す（発動しない）

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `which` | enum | `"first"` | どのオーブ `first`=いちばん古い（左端）から / `last`=いちばん新しい（右端）から / `random`=ランダム / `all`=すべて |
| `count` | num | `1` | 数（「すべて」の時は使わない） |
| `orb` | orb |  | 種類で絞る（空ならどれでも） |

### 組み合わせ

#### `summon` — 敵を呼び出す

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `enemy` * | enemy |  | 敵 |
| `count` | num | `1` | 数 |
| `max` | num | `0` | 同じ敵の上限（生きている同じ敵がこの数になったら呼ばない（0 = 上限なし）） |

#### `repeat` — 繰り返す

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `times` * | num |  | 回数 |
| `effects` | effects |  | 繰り返す効果 |

#### `forEach` — 一人ずつ

既定の受け手: `allEnemies`

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `effects` | effects |  | 一人ずつ行う効果（中の効果では target がその一人になる（例: 回数を target.poison にすると、敵ごとにその敵の毒の数だけ当たる）） |
| `to` | target |  | 対象 |

#### `if` — 条件で分ける

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `cond` * | cond |  | 条件（例: target.vulnerable > 0） |
| `then` | effects |  | 成り立つとき |
| `else` | effects |  | 成り立たないとき |

### プラグイン

#### `lifesteal` — 吸収攻撃（削った分だけ回復）

既定の受け手: `target`

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | ダメージ量 |
| `ratio` | num | `1` | 回復の割合（0.5 なら削った量の半分） |
| `to` | target |  | 対象 |

#### `execute` — とどめ（HPが少ない相手を倒す）

既定の受け手: `target`

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | ダメージ量 |
| `threshold` | num | `25` | HP割合のしきい値(%) |
| `to` | target |  | 対象 |

#### `enterWrath` — 構え: 憤怒に入る

既定の受け手: なし

#### `enterCalm` — 構え: 平静に入る

既定の受け手: なし

#### `enterDivinity` — 構え: 神格に入る

既定の受け手: なし

#### `exitStance` — 構え: 構えを解く

既定の受け手: なし

#### `mantra` — マントラを得る（10で神格）

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | 量 |

#### `scry` — 占術（山札の上を見て捨てる）

既定の受け手: なし

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `count` * | num |  | 枚数 |

`*` は必須。型の意味: num=数値か式 / int=整数 / bool=真偽 / string=文字 / cond=条件式 / enum=選択肢 / status=状態ID / card=カードID / cardOrSelf=カードIDか `$self` / target=受け手 / relic=レリックID / encounter=遭遇ID / page=イベントのページ / event=イベントID / effects=効果の入れ子

### 受け手（to）

| 値 | 意味 |
| --- | --- |
| `target` | 対象（選んだ敵／敵から見たプレイヤー／イベントの相手） |
| `self` | 自分 |
| `allEnemies` | 相手全員 |
| `randomEnemy` | ランダムな相手 |
| `allAllies` | 味方全員 |
| `all` | 全員 |

## 冒険の効果（イベント・レリックを拾った時・戦闘に勝った時）

イベントの選択肢の `effects` と、レリックの `onPickup`（拾った時）・`onBattleWon`（戦闘に勝った時。報酬画面の前に働き、式で `elite` / `boss` が使える）に並べる部品です。戦闘の外で、デッキ・HP・ゴールド・レリックを変えます。

```json
{ "label": "{bet}ゴールド賭ける", "enableIf": "gold >= bet", "effects": [
  { "op": "loseGold", "amount": "bet" },
  { "op": "chance", "percent": 45, "then": [{ "op": "gainGold", "amount": "prize" }, { "op": "goto", "page": "win" }], "else": [{ "op": "goto", "page": "lose" }] }
] }
```

- 式で使える変数: `gold` `hp` `maxHp` `hpPct` `floor`（今の階、1始まり）`deck` `deck.<種類>` `deck.upgradable` `relics` `relics.losable`（ランダムな loseRelic で失いうる数。初期と「失わない」レリックを除く）`relic.<ID>`（持っていれば1）`removals`（ショップで削除した回数）`counter.<名前>`（setCounter / addCounter の数）`battleStatus.<状態ID>`（gainBattleStatus の量）と、イベントの `vars`。
- カードを選ばせる効果（取り除く・強化・変化・複製・見せて選ばせる）は画面で選ぶまで待ち、残りの効果はそのあとに続きます。

### HP・ゴールド

#### `gainGold` — ゴールドを得る

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | 量 |

#### `loseGold` — ゴールドを失う

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | 量（所持金より多ければ0になる） |

#### `heal` — HPを回復

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | 量（例: maxHp * 0.25） |

#### `loseHp` — HPを失う

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | 量（冒険中はHP1で止まる） |

#### `gainMaxHp` — 最大HPを増やす

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | 量 |

#### `loseMaxHp` — 最大HPを減らす

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `amount` * | num |  | 量 |

#### `gainBattleStatus` — 毎戦闘の開始時に状態を得る（この冒険の間ずっと）

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `status` * | status |  | 状態 |
| `stacks` * | num | `1` | 量（マイナスで減らす。今の量は式で battleStatus.<状態ID>） |

### デッキ

#### `addCard` — カードをデッキに加える

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `card` * | card |  | カード |
| `count` | num | `1` | 枚数 |
| `upgraded` | bool | `false` | 強化済み |

#### `addRandomCard` — ランダムなカードを加える

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `count` | num | `1` | 枚数 |
| `rarity` | enum | `""` | レアリティ `""`=ふつうの出やすさで / `common`=コモン / `uncommon`=アンコモン / `rare`=レア |
| `type` | enum | `""` | 種類 `""`=どれでも / `attack`=アタック / `skill`=スキル / `power`=パワー / `status`=状態異常 / `curse`=呪い |
| `colorless` | bool | `false` | 共通（colorless）から |
| `upgraded` | bool | `false` | 強化済み |

#### `offerCards` — カードを見せて1枚選ばせる

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `count` | num | `3` | 候補の数 |
| `rarity` | enum | `""` | レアリティ `""`=ふつうの出やすさで / `common`=コモン / `uncommon`=アンコモン / `rare`=レア |
| `type` | enum | `""` | 種類 `""`=どれでも / `attack`=アタック / `skill`=スキル / `power`=パワー / `status`=状態異常 / `curse`=呪い |
| `colorless` | bool | `false` | 共通（colorless）から |
| `upgraded` | bool | `false` | 強化済み |
| `canSkip` | bool | `true` | 選ばずに済ませられる |

#### `removeCards` — デッキからカードを取り除く

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `count` | num | `1` | 枚数 |
| `select` | enum | `"choose"` | 選び方 `choose`=プレイヤーが選ぶ / `random`=ランダム |
| `filter` | enum | `""` | 種類 `""`=どれでも / `attack`=アタック / `skill`=スキル / `power`=パワー / `status`=状態異常 / `curse`=呪い |

#### `upgradeCards` — デッキのカードを強化

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `count` | num | `1` | 枚数 |
| `select` | enum | `"choose"` | 選び方 `choose`=プレイヤーが選ぶ / `random`=ランダム |
| `filter` | enum | `""` | 種類 `""`=どれでも / `attack`=アタック / `skill`=スキル / `power`=パワー / `status`=状態異常 / `curse`=呪い |

#### `transformCards` — カードを別のカードに変える

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `count` | num | `1` | 枚数 |
| `select` | enum | `"choose"` | 選び方 `choose`=プレイヤーが選ぶ / `random`=ランダム |
| `filter` | enum | `""` | 種類 `""`=どれでも / `attack`=アタック / `skill`=スキル / `power`=パワー / `status`=状態異常 / `curse`=呪い |

#### `enchantCards` — カードにエンチャントを付ける

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `ench` * | string |  | エンチャント（rules.json → enchantments のID） |
| `count` | num | `1` | 枚数 |
| `select` | enum | `"choose"` | 選び方 `choose`=プレイヤーが選ぶ / `random`=ランダム |
| `filter` | enum | `""` | 種類 `""`=どれでも / `attack`=アタック / `skill`=スキル / `power`=パワー / `status`=状態異常 / `curse`=呪い |

#### `duplicateCard` — カードを複製する

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `count` | num | `1` | 枚数 |
| `select` | enum | `"choose"` | 選び方 `choose`=プレイヤーが選ぶ / `random`=ランダム |
| `filter` | enum | `""` | 種類 `""`=どれでも / `attack`=アタック / `skill`=スキル / `power`=パワー / `status`=状態異常 / `curse`=呪い |

### レリック・ポーション

#### `gainRelic` — レリックを得る

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `relic` | relic |  | レリック（空ならランダム） |
| `rarity` | enum | `""` | ランダムの時のレアリティ `""`=ふつうの出やすさで / `common`=コモン / `uncommon`=アンコモン / `rare`=レア / `boss`=ボス / `shop`=ショップ |

#### `gainPotion` — ポーションを得る

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `potion` | potion |  | ポーション（空ならランダム） |
| `rarity` | enum | `""` | ランダムの時のレアリティ `""`=ふつうの出やすさで / `common`=コモン / `uncommon`=アンコモン / `rare`=レア |
| `count` | num | `1` | 数 |

#### `addPotionSlots` — ポーションの枠を増やす

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `count` | num | `1` | 数 |

#### `loseRelic` — レリックを失う

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `relic` | relic |  | レリック（空なら持っている中からランダム（初期レリックは除く）。「失わない」レリックは指定しても残る） |
| `starter` | bool | `false` | 初期レリックを失う（ボスのレリックとの交換用） |

### 組み合わせ・進行

#### `setCounter` — 冒険の数を決める

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `name` * | string |  | 名前（式では counter.<名前>（まだ無ければ0）） |
| `value` * | num | `0` | 値 |

#### `addCounter` — 冒険の数を増やす

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `name` * | string |  | 名前（式では counter.<名前>（まだ無ければ0）） |
| `amount` | num | `1` | 量 |

#### `queueEvent` — 報酬のあとでイベントを始める

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `event` * | event |  | イベント（レリックの「戦闘に勝った時」で選択肢を出したい時に。報酬画面を出たあとに始まる（幕のボスのあとは出ない）） |

#### `if` — もし〜なら

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `cond` * | cond |  | 条件（例: gold >= 100） |
| `then` | effects |  | なら |
| `else` | effects |  | でなければ |

#### `chance` — 確率で

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `percent` * | num | `50` | 確率(%) |
| `then` | effects |  | 当たり |
| `else` | effects |  | 外れ |

#### `goto` — イベントのページへ進む

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `page` * | page |  | ページ |

#### `endEvent` — イベントを終える

#### `fight` — 戦闘を始める

| 項目 | 型 | 既定 | 説明 |
| --- | --- | --- | --- |
| `encounter` * | encounter |  | 遭遇 |
| `reward` | enum | `"normal"` | 勝った時の報酬 `normal`=通常戦と同じ / `elite`=エリート戦と同じ（レリック付き） / `none`=なし |

## トリガー（triggers）

状態・レリック・カード（手札にある間 `handTriggers`）に付けます。

```json
{ "on": "attacked", "by": "self", "when": "amount > 0", "if": { "cardType": "attack" }, "effects": [ { "op": "damage", "amount": "stacks", "kind": "raw", "to": "target" } ] }
```

- `when`: 条件式（成り立つ時だけ）。`if`: `cardType` / `cardTypeNot` / `every`（N回に1回）/ `turn`（Nターン目）/ `orb`（生成・発動したオーブの種類）/ `status`（増えた・与えた状態の種類。statusGained・debuffApplied で使う）
- 状態のトリガーでは `stacks` が自分の量、`"status": "$self"` が自分の状態IDを指します。
- レリックの `use`（`effects` / `charges` / `per` / `when` / `stages`）は、戦闘中にプレイヤーが押して使う効果です。トリガーではなく、ここの効果をそのまま並べます（カードを選ぶ効果も画面で選べます）。
- トリガーの効果はふつうプレイヤーに選ばせず自動で決まります（カードを選ぶ効果はランダム、占術は呪い・状態異常だけ捨てる）。ただし主人公自身の状態・レリック・オーブの `turnStart` だけは、カードを引く前にプレイヤーに選ばせます（レリックで毎ターン占術 など）。

### いつ（on）

| 値 | 意味 |
| --- | --- |
| `battleStart` | 戦闘開始時 |
| `battleEnd` | 戦闘勝利時 |
| `turnStart` | ターン開始時 |
| `turnEnd` | ターン終了時 |
| `cardPlayed` | カードを使った時 |
| `cardDrawn` | カードを引いた時 |
| `cardExhausted` | カードが廃棄された時 |
| `cardDiscarded` | 手札からカードを捨てた時 |
| `shuffle` | 山札をシャッフルした時 |
| `attacked` | 攻撃された時（ブロックされても） |
| `attackDealt` | 攻撃した時 |
| `damaged` | HPを失った時 |
| `blockGained` | ブロックを得た時 |
| `debuffApplied` | 相手に弱体を与えた時 |
| `statusGained` | 状態が増えた時 |
| `death` | 倒れた時 |
| `potionUsed` | ポーションを使った時 |
| `orbChanneled` | オーブを生成した時 |
| `orbEvoked` | オーブを発動した時 |
| `cardRetained` | カードを保留した時（ターン終了時に手札に残った） |
| `turnDrawn` | ターン開始時にカードを引いた後（ターン開始時の効果がすべて済んでから） |

### 誰に起きた時（by）

| 値 | 意味 |
| --- | --- |
| `self` | 自分に起きた時 |
| `opponent` | 相手に起きた時 |
| `ally` | 味方に起きた時 |
| `any` | 誰に起きても |

## 数値補正（modifiers）

状態・レリック・カード（手札にある間 `handModifiers`）に付けます。

```json
{ "stat": "attackDealt", "op": "mul", "value": 0.75, "when": "" }
```

- カードの `tags`（自由な目印の配列）は、式で `hand.tag.<タグ>`（手札の枚数）・`card.tag.<タグ>` と読め、`moveCards` の `tag` で絞れます。
- 敵の `tags`（自由な目印の配列）に `boss` などを入れると、vfx.json の `enemy.death.<タグ>` があればその演出で倒れます（敵ごとの `vfx.death` が先、無ければ共通の `enemy.death`）。
- 状態の `max` は量の上限（式も可）です。

### 補正する数値（stat）

| 値 | 意味 |
| --- | --- |
| `attackDealt` | 与える攻撃ダメージ |
| `attackTaken` | 受ける攻撃ダメージ |
| `blockGained` | 得るブロック |
| `hpLoss` | 失うHP（ブロック後） |
| `drawPerTurn` | ターン開始時に引く枚数 |
| `energyPerTurn` | ターン開始時のエネルギー |
| `healReceived` | 回復量 |
| `randomTarget` | 1以上なら単体カードの対象がランダム |

### 演算（op）

| 値 | 意味 |
| --- | --- |
| `add` | 足す |
| `mul` | 掛ける |
| `cap` | 上限にする |

### 状態の旗（flags）

| 値 | 意味 |
| --- | --- |
| `retainBlock` | ブロックがターン開始時に消えない |
| `noDraw` | カードを引けない |
| `negateDebuff` | 次の弱体を無効にして1減る（結界） |
| `preventHpLoss` | 次のHP減少を防いで1減る（緩衝） |
| `endure` | HPが0になる代わりに1で踏みとどまって1減る（戦闘続行） |
| `cannotPlay:attack` | アタックを使えない |
| `cannotPlay:skill` | スキルを使えない |
| `cannotPlay:power` | パワーを使えない |
| `hidden` | 状態アイコンに出さない |
| `minion` | 手下: ほかの敵がいなくなると一緒に消える（敵に付ける） |
| `retainHand` | ターン終了時に手札を捨てない（エセリアルは消える） |

### 重なり方（stacking）

| 値 | 意味 |
| --- | --- |
| `intensity` | 強さ（数値がそのまま効く） |
| `duration` | ターン数（毎ターン減る想定） |
| `counter` | 回数・印（1なら数字を出さない） |

### 減り方（decay）

| 値 | 意味 |
| --- | --- |
| `none` | 減らない |
| `turnStart` | 持ち主のターン開始時に1減る |
| `turnEnd` | 持ち主のターン終了時に1減る |
| `clearTurnStart` | ターン開始時に消える |
| `clearTurnEnd` | ターン終了時に消える |

## オーブ（orbs.json）

主人公の「オーブの枠」（`orbSlots`）に並ぶ玉です。効果 `channel` で右端に生成し、枠がいっぱいなら左端（いちばん古い）を発動してから置きます。
中身はカード・状態と同じ効果の組み合わせなので、エディターの効果ならどれでもオーブに入れられます。

```json
{ "id": "dark", "name": "闇のオーブ", "icon": "orb.dark", "vars": { "charge": 6 },
  "desc": "発動: 敵1体に{c}ダメージ", "descVars": { "c": "orb.charge" },
  "passive": [{ "op": "orbVar", "name": "charge", "add": "6 + self.focus" }],
  "evoke": [{ "op": "damage", "amount": "orb.charge", "kind": "raw", "to": "target" }] }
```

| 項目 | 意味 |
| --- | --- |
| `passive` | 持っている間、`passiveOn`（`turnEnd` 既定 / `turnStart`）に毎回起きる効果 |
| `evoke` | 発動した時の効果。発動したオーブは消える |
| `triggers` | 持っている間だけ働くほかのトリガー（状態と同じ形） |
| `vars` | オーブの変数の初期値。効果 `orbVar` で増減し、式で `orb.名前` |
| `desc` / `descVars` | 説明文。`{名前}` は `descVars` の式の今の値（集中などが入る）。最初の値はオーブの右下の数字にもなる |
| `noRandom` | 「ランダムなオーブを生成」で出ない |
| `color` | 縁の色 |

- オーブの効果の中では `self` は主人公、`target` はカードで選んだ敵（なければ先頭の敵）です。
- カードから発動した時だけプレイヤーがカードを選びます。ターン終了時やトリガーでは自動で選ばれます。
- 集中のような補正はエンジンの決まりではなく、式で `3 + self.focus` のように書きます（基本パックの状態 `focus`）。
- トリガーのイベント `orbChanneled` / `orbEvoked` と、`if` の `orb`（オーブの種類で絞る）で、オーブに反応する状態やレリックが作れます。

| ID | 名前 | 説明 |
| --- | --- | --- |
| `spark` | 雷のオーブ | ターン終了時: ランダムな敵に3ダメージ 発動: ランダムな敵に8ダメージ （誘雷中は敵全体） |
| `frost` | 氷のオーブ | ターン終了時: ブロックを2得る 発動: ブロックを5得る |
| `dark` | 闇のオーブ | 発動: 敵1体に6ダメージ ターン終了時: 発動のダメージが6増える |
| `plasma` | プラズマのオーブ | ターン開始時: エネルギーを1得る 発動: エネルギーを2得る |
| `venom` | 毒霧のオーブ | ターン終了時: 敵全体に毒を1与える 発動: 敵全体に毒を4与える |

## 式で使える変数

```
式で使える変数:
X（Xコストで払ったエネルギー） / stacks（状態の量） / amount（イベントの量: 受けたダメージなど） / turn / energy
hand.count・hand.attack… / hand.tag.<タグ>（そのタグのカードが手札に何枚）/ hand.retain（保留のカードが手札に何枚）/ draw.count / discard.count / exhaust.count / enemies（生きている敵の数）/ enemies.attacking（攻撃予定の敵の数）
cardsThisTurn / attacksThisTurn / skillsThisTurn / cardsThisCombat / discardsThisCombat（この戦闘で手札から捨てた枚数）
self.hp / self.maxHp / self.hpPct / self.block / self.<状態ID>（例: self.strength）/ self.hpLostThisTurn / self.buffs・self.debuffs（強化・弱体の種類の数）
target.…（同じ形。target.intentAttack は相手が攻撃予定なら1）/ player.…
card.<変数名>（カードの変数）/ card.upgraded / card.cost / card.tag.<タグ>（そのタグがあれば1）/ card.held（保留して手札に残ったターン数）
gold（所持金。戦闘中に得た分も入る）
orbs.count（オーブの数）/ orbs.slots（枠の数）/ orbs.empty（空き枠）/ orbs.unique（種類の数）/ orbs.<オーブID>（その種類の数）
orb.<変数名>・orb.index（オーブの効果の中: このオーブの変数・左から何番目か）
演算: + - * / %、比較 < <= > >= == !=、&& || !、a ? b : c、min max floor ceil round abs
```

### カードのキーワード（keywords）

| 値 | 意味 |
| --- | --- |
| `exhaust` | 廃棄 |
| `ethereal` | エセリアル |
| `retain` | 保留 |
| `innate` | 天賦 |
| `unremovable` | 除去不可 |

### カードの対象（target）

| 値 | 意味 |
| --- | --- |
| `enemy` | 敵1体を選ぶ |
| `all_enemies` | 敵全体 |
| `self` | 自分 |
| `none` | 対象なし |

### 敵の予告（intent）

| 値 | 意味 |
| --- | --- |
| `attack` | 攻撃 |
| `defend` | 防御 |
| `buff` | 強化 |
| `debuff` | 弱体化 |
| `attack_defend` | 攻撃と防御 |
| `attack_debuff` | 攻撃と弱体化 |
| `attack_buff` | 攻撃と強化 |
| `defend_buff` | 防御と強化 |
| `sleep` | 眠り |
| `escape` | 逃走 |
| `unknown` | 不明 |

## 基本パックの状態

| ID | 名前 | 種類 | 説明 |
| --- | --- | --- | --- |
| `strength` | 筋力 | 強化 | 攻撃のダメージが{stacks}増える（マイナスなら減る） |
| `dexterity` | 敏捷 | 強化 | カードで得るブロックが{stacks}増える（マイナスなら減る） |
| `artifact` | 結界 | 強化 | 次に受ける弱体を{stacks}回まで無効にする |
| `barricade` | 防壁 | 強化 | ターン開始時にブロックが消えない |
| `blur` | 持続防御 | 強化 | あと{stacks}ターン、ターン開始時にブロックが消えない |
| `buffer` | 緩衝 | 強化 | 次にHPを失うのを{stacks}回まで防ぐ |
| `intangible` | 霊体化 | 強化 | 失うHPが1回につき1になる（あと{stacks}ターン） |
| `thorns` | 棘 | 強化 | 攻撃されるたび、攻撃してきた相手に{stacks}ダメージを与える |
| `metallicize` | 鉄の意志 | 強化 | ターン終了時にブロックを{stacks}得る |
| `plated_armor` | 装甲板 | 強化 | ターン終了時にブロックを{stacks}得る。攻撃でHPを失うと1減る |
| `regeneration` | 再生 | 強化 | ターン終了時にHPを{stacks}回復し、再生が1減る |
| `ritual` | 儀式 | 強化 | ターン終了時に筋力を{stacks}得る |
| `vigor` | 気迫 | 強化 | 次に使うアタックのダメージが{stacks}増える |
| `double_damage` | 倍撃 | 強化 | 攻撃のダメージが2倍になる（あと{stacks}ターン） |
| `double_tap` | 連撃の構え | 強化 | 次の{stacks}枚のアタックは2回使われる |
| `burst` | 連続詠唱 | 強化 | 次の{stacks}枚のスキルは2回使われる |
| `rage` | 激昂 | 強化 | このターン、アタックを使うたびにブロックを{stacks}得る |
| `demon_form` | 魔人化 | 強化 | ターン開始時に筋力を{stacks}得る |
| `noxious_fumes` | 毒霧 | 強化 | ターン開始時に相手全員に毒を{stacks}与える |
| `berserk` | 狂戦士 | 強化 | ターン開始時のエネルギーが{stacks}増える |
| `energized` | 充填 | 強化 | 次のターン開始時にエネルギーを{stacks}得る |
| `draw_next` | 準備 | 強化 | 次のターン開始時にカードを{stacks}枚多く引く |
| `next_block` | 次の守り | 強化 | 次のターン開始時にブロックを{stacks}得る |
| `after_image` | 残像 | 強化 | カードを使うたびにブロックを{stacks}得る |
| `thousand_cuts` | 千刃 | 強化 | カードを使うたびに相手全員に{stacks}ダメージを与える |
| `juggernaut` | 重戦車 | 強化 | ブロックを得るたびにランダムな相手に{stacks}ダメージを与える |
| `envenom` | 毒塗り | 強化 | 攻撃でHPを削るたび、その相手に毒を{stacks}与える |
| `feel_no_pain` | 無痛 | 強化 | カードが廃棄されるたびにブロックを{stacks}得る |
| `exhaust_draw` | 廃棄の糧 | 強化 | カードが廃棄されるたびにカードを{stacks}枚引く |
| `evolve` | 進化 | 強化 | 状態異常カードを引くたびにカードを{stacks}枚引く |
| `fire_breathing` | 火の息 | 強化 | 状態異常か呪いのカードを引くたびに相手全員に{stacks}ダメージ |
| `combust` | 燃焼 | 強化 | ターン終了時にHPを1失い、相手全員に{stacks}ダメージを与える |
| `brutality` | 残虐 | 強化 | ターン開始時にHPを{stacks}失い、カードを{stacks}枚引く |
| `panache` | 見栄 | 強化 | 1ターンにカードを5枚使うたびに相手全員に{stacks}ダメージ |
| `sadistic` | 嗜虐 | 強化 | 相手に弱体を与えるたび、その相手に{stacks}ダメージ |
| `malleable` | 可塑 | 強化 | 攻撃でHPを失うたびにブロックを{stacks}得て、可塑が1増える |
| `curl_up` | 丸まり | 強化 | 初めて攻撃でHPを失ったとき、ブロックを{stacks}得る |
| `angry` | 憤怒 | 強化 | 攻撃でHPを失うたびに筋力を{stacks}得る |
| `sharp_hide` | 鋭い皮 | 強化 | 相手がアタックを使うたび、その相手に{stacks}ダメージ |
| `curiosity` | 好奇心 | 強化 | 相手がパワーを使うたびに筋力を{stacks}得る |
| `beat_of_death` | 死の鼓動 | 強化 | 相手がカードを使うたび、その相手に{stacks}ダメージ |
| `spore_cloud` | 胞子雲 | 強化 | 倒れたとき、相手に脆弱を{stacks}与える |
| `flight` | 飛行 | 強化 | 受ける攻撃のダメージが半分になる。攻撃でHPを失うと1減る |
| `invincible` | 不壊 | 強化 | 1ターンに失うHPは合計{stacks}まで |
| `fading` | 消滅 | 強化 | {stacks}ターン後に消える |
| `slow` | 鈍化 | 弱体 | 相手がこのターンに使ったカード1枚につき、受ける攻撃のダメージが10%増える |
| `vulnerable` | 脆弱 | 弱体 | 受ける攻撃のダメージが50%増える（あと{stacks}ターン） |
| `weak` | 弱体 | 弱体 | 与える攻撃のダメージが25%減る（あと{stacks}ターン） |
| `frail` | 衰弱 | 弱体 | 得るブロックが25%減る（あと{stacks}ターン） |
| `poison` | 毒 | 弱体 | ターン開始時にHPを{stacks}失い、毒が1減る |
| `constricted` | 締め付け | 弱体 | ターン終了時にHPを{stacks}失う |
| `entangled` | 拘束 | 弱体 | アタックを使えない（あと{stacks}ターン） |
| `no_draw` | ドロー不可 | 弱体 | このターンはカードを引けない |
| `draw_down` | 手札減少 | 弱体 | ターン開始時に引くカードが1枚減る（あと{stacks}ターン） |
| `hex` | 呪縛 | 弱体 | アタック以外を使うたびに幻惑を{stacks}枚山札に加える |
| `strength_down` | 筋力低下 | 弱体 | ターン終了時に筋力を{stacks}失う |
| `dexterity_down` | 敏捷低下 | 弱体 | ターン終了時に敏捷を{stacks}失う |
| `shackled` | 枷 | 弱体 | ターン終了時に失っていた筋力{stacks}を取り戻す |
| `no_block` | 防御不能 | 弱体 | カードでブロックを得られない（あと{stacks}ターン） |
| `confused` | 混乱 | 弱体 | 引いたカードのコストが0〜3のランダムになる |
| `nimble` | 軽業 | 強化 | 手札からカードを捨てるたびにブロックを{stacks}得る |
| `blade_rain` | 刃の雨 | 強化 | ターン開始時にナイフを{stacks}枚手札に加える |
| `wrath` | 憤怒 | 強化 | 構え: 与える攻撃ダメージと受ける攻撃ダメージが2倍 |
| `calm` | 平静 | 強化 | 構え: この構えから出るとエネルギーを2得る |
| `divinity` | 神格 | 強化 | 構え: 与える攻撃ダメージが3倍。入った時にエネルギーを3得る。ターン終了時に解ける |
| `mantra` | マントラ | 強化 | 10たまると10減って神格の構えに入る |
| `stance_guard` | 心の砦 | 強化 | 構えが変わるたびにブロックを{stacks}得る |
| `clarity` | 澄んだ心 | 強化 | 占術するたびにブロックを{stacks}得る |
| `devotion` | 帰依 | 強化 | ターン開始時にマントラを{stacks}得る |
| `asura` | 修羅 | 強化 | 憤怒中、受ける攻撃ダメージが半分になる（2倍と打ち消し合う） |
| `focus` | 集中 | 強化 | オーブの効果が{stacks}強くなる（マイナスなら弱くなる） |
| `loop` | 循環 | 強化 | ターン開始時に、いちばん古いオーブの通常効果を{stacks}回起こす |
| `storm` | 嵐 | 強化 | パワーを使うたびに雷のオーブを{stacks}個生成する |
| `electro` | 誘雷 | 強化 | 雷のオーブのダメージが敵全体に当たる |
| `bias` | 偏向 | 弱体 | ターン開始時に集中を{stacks}失う |
| `cold_core` | 冷却核 | 強化 | 氷のオーブを生成するたびにカードを{stacks}枚引く |

## 画面・部品・アクション

画面ID: `TITLE` `ORIGINSELECT` `CHARSELECT` `MAP` `BATTLE` `REWARD` `REST` `SHOP` `EVENT` `RESULT`

### 部品（bind）

| bind | 中身 |
| --- | --- |
| `title.bg` | 背景（theme.backgrounds の画面ごとの絵） |
| `title.name` | ゲームのタイトル |
| `title.sub` | サブタイトル |
| `title.continue` | つづきから（中断データが無い間は押せない） |
| `title.portrait` | 最初の主人公の顔 |
| `title.intro` | 主人公の紹介 |
| `title.start` | 「はじめから」ボタンの文字 |
| `sound.toggle` | 音のオン・オフ |
| `menu.button` | ☰ メニューのボタン（on="tap: openMenu"。rules.json → ui.menu が切ってあれば隠れる） |
| `codex.button` | 図鑑のボタン（on="tap: openCodex"。rules.json → ui.codex で切ってあれば隠れる） |
| `originselect.title` | 出自選択の見出し。文字は text の originselect.title |
| `originselect.art` | 選んでいる出自の絵 |
| `originselect.name` | 出自の名前と肩書 |
| `originselect.info` | 出自の紹介と、最初にもらえるレリックの説明（全員に共通のものは出さない） |
| `originselect.relics` | 出自でもらえるレリックを、アイコン・名前・効果の行で並べる（originselect.info の代わりに使う。全員に共通のものは出さない） |
| `originselect.list` | 出自の一覧（タップで選ぶ。折り返して並ぶ） |
| `charselect.title` | 主人公選択の見出し |
| `charselect.art` | 選んでいる主人公の絵 |
| `charselect.name` | 名前と肩書 |
| `charselect.info` | 紹介と初期ステータス |
| `charselect.intro` | 主人公の紹介文だけ（charselect.info を分けて置きたい時）。文の中で改行すると段落に分かれるので、セリフを分けて見せられる |
| `charselect.stats` | 初期ステータスのタイル（HP・エネルギー・所持金・初期デッキの枚数） |
| `charselect.relics` | 最初のレリックを、アイコン・名前・効果の行で並べる |
| `charselect.list` | 主人公の一覧（タップで選ぶ） |
| `charselect.ascension` | アセンション（難易度）の選択。◀▶で切り替え、そのレベルの内容を表示。rules.json → ascension が無ければ隠れる |
| `player.face` | 主人公の顔（表情が変わる） |
| `player.name` | 主人公の名前 |
| `player.hp` | HPゲージ |
| `player.hpBlock` | HPとブロックのゲージ（戦闘） |
| `player.statuses` | 主人公の状態アイコン |
| `player.orbs` | オーブの枠（左から発動。数字は通常効果の値。タップで説明。枠が0の主人公では空） |
| `player.relicUses` | 戦闘中に使えるレリック（relics の use。残りの回数を印で表示。高さが40以上なら名前も出る。タップで確認を開く） |
| `relicUse.info` | 使えるレリックの確認の中身（名前・残りの回数・説明。show="relicUse" の重ね表示に置く） |
| `relicUse.options` | 使えるレリックの、選べる効果の一覧（use.options。タップで選び、relicUse.use で使う。無ければ空） |
| `relicUse.use` | 使えるレリックを使うボタン（on="tap: useRelic"。使えない時は押せない） |
| `run.floor` | 階層 |
| `run.gold` | 所持金 |
| `run.relics` | レリックの一覧 |
| `deck.button` | デッキの枚数ボタン |
| `deck.title` | デッキ一覧の見出し |
| `deck.cards` | デッキのカード一覧 |
| `map` | マップ（スクロール） |
| `enemies` | 敵の配置領域 |
| `hand` | 手札 |
| `battle.energy` | エネルギー |
| `battle.endTurn` | ターン終了ボタン |
| `battle.banner` | ターン表示などの帯 |
| `pile.draw` | 山札ボタン |
| `pile.discard` | 捨て札ボタン |
| `pile.exhaust` | 廃棄ボタン |
| `pile.hand` | 手札の一覧ボタン（手札をカードの一覧で見る） |
| `pile.title` | 山札・捨て札一覧の見出し |
| `pile.cards` | 山札・捨て札のカード一覧 |
| `choice.prompt` | カード選択の案内文 |
| `choice.cards` | 選べるカード |
| `choice.confirm` | カード選択の決定ボタン |
| `info.body` | 長押しで出る詳細 |
| `reward.title` | 報酬の見出し |
| `reward.items` | ゴールド・レリック |
| `reward.cardTitle` | カード選択の見出し |
| `reward.cards` | カードの候補 |
| `reward.next` | 次へボタンの文字 |
| `rest.art` | 焚き火の絵 |
| `rest.title` | 焚き火の見出し |
| `rest.heal` | 休むボタン |
| `rest.upgrade` | 鍛えるボタン |
| `upgrade.title` | 強化するカード一覧の見出し |
| `upgrade.cards` | 強化できるカード |
| `result.portrait` | 結果画面の顔 |
| `result.title` | 勝敗 |
| `result.stats` | 記録 |
| `result.score` | スコアとシード |
| `result.tap` | 一枚絵を見せている間の「タップで結果へ」の文字（show="endingArt" と一緒に使う） |
| `result.servant` | 結果画面の主人公（顔・見出し・名前・クラス role）。見出しは text の result.servant |
| `result.origin` | 結果画面の出自（絵・見出し・名前）。見出しは text の result.d.origin。出自が無ければ空 |
| `result.details` | 細かい結果（到達・戦闘・持ち物の表） |
| `charselect.seed` | シード指定ボタンの文字 |
| `history.list` | これまでの冒険の記録（タイトルの「記録」） |
| `run.potions` | ポーションの枠（タップで使う・捨てる） |
| `reward.relicTitle` | ボスのレリックを選ぶシートの見出し |
| `reward.relicChoices` | ボスのレリックの候補（タップで1つ取る） |
| `potion.info` | ポーションの説明（ポーションのメニュー） |
| `potion.use` | ポーションを使うボタン |
| `shop.merchant` | 店主の絵 |
| `shop.title` | ショップの見出し |
| `shop.say` | 店主のひとこと（買うと変わる） |
| `shop.tab.cards` | 「カード」タブ |
| `shop.tab.other` | 「レリック・サービス」タブ |
| `shop.cards` | 売り物のカード（値札つき。タップで確認） |
| `shop.relics` | 売り物のレリック（タップで確認） |
| `shop.removal` | カード削除サービス |
| `shop.preview` | 購入確認の中身（カードかレリック） |
| `shop.buy` | 購入ボタン |
| `event.art` | イベントの絵 |
| `event.name` | イベントの名前 |
| `event.text` | イベントの文章 |
| `event.options` | イベントの選択肢（ボタンの列） |
| `rest.actions` | 焚き火の追加の行動（レリックや rules.rest.actions。掘る・瞑想など） |
| `deckpick.title` | デッキから選ぶ時の案内文 |
| `deckpick.cards` | 選べるカード |
| `deckpick.confirm` | 決定ボタン |
| `deckpick.cancel` | やめる／選ばない／戻るボタン |

### アクション（on="tap: …"）

| アクション | 働き |
| --- | --- |
| `newRun` | 新しい冒険（出自があれば出自の選択へ、主人公が2人以上なら主人公の選択へ） |
| `pickOrigin` | 選んだ出自で主人公の選択へ進む（主人公が1人ならそのまま出発） |
| `startRun` | 選んだ主人公で冒険を始める |
| `continueRun` | 保存した冒険の続き |
| `abandonRun` | 保存を消す |
| `toTitle` | タイトルへ |
| `open` | 重ね表示を開く（open → ID） |
| `close` | 重ね表示を閉じる（close → ID） |
| `openIf` | フラグが立っていれば重ね表示を開き、後ろの操作はしない（openIf(hasSave) → ID / tap: newRun で、中断データがある時だけ確認を挟む） |
| `showPile` | 山を表示（showPile(draw\|discard\|exhaust)） |
| `endTurn` | ターン終了 |
| `confirmChoice` | カード選択を決定 |
| `leaveNode` | マップへ戻る |
| `restHeal` | 焚き火で休む |
| `toggleSound` | 音のオン・オフ |
| `openMenu` | ☰ メニュー（ゲームスピード・音量・図鑑・タイトルへ）を開く |
| `openCodex` | 図鑑を開く（openCodex(cards\|relics\|potions\|enemies) で最初のタブ） |
| `shopTab` | ショップのタブを切り替える（shopTab(cards\|other)） |
| `shopBuy` | 確認中の品物を買う |
| `shopCancel` | 購入確認を閉じる |
| `shopRemoval` | カード削除を始める |
| `confirmDeckChoice` | デッキから選んだカードで決定 |
| `cancelDeckChoice` | デッキからの選択をやめる（選ばない） |
| `usePotion` | メニューで選んだポーションを使う |
| `discardPotion` | メニューで選んだポーションを捨てる |
| `closePotion` | ポーションのメニューを閉じる |
| `useRelic` | 確認中の使えるレリックを使う |
| `closeRelicUse` | 使えるレリックの確認を閉じる |
| `closeRelicChoice` | ボスのレリックのシートを閉じる（あとで選ぶ） |
| `setSeed` | 次の冒険のシードを入力する（空ならランダム） |
| `clearHistory` | 冒険の記録を消す |
| `showResult` | 結果画面で、一枚絵の上に結果を出す |

### UIスキンの部品（skin）

| 部品名 | 場所 |
| --- | --- |
| `button` | ボタン |
| `button.primary` | 主要ボタン（はじめから・ターン終了） |
| `button.disabled` | 押せないボタン |
| `dialog` | 重ね表示の枠 |
| `panel` | 枠（frame 要素に skin="panel"） |
| `topbar` | 上部バー |
| `banner` | ターン表示の帯 |
| `reward.item` | 報酬の項目 |
| `map.node` | マップのノード |
| `map.node.boss` | ボスのノード |
| `gauge.track` | ゲージの枠 |
| `gauge.fill` | ゲージの中身 |
| `energy` | エネルギーの玉 |
| `card.frame.attack` | カード枠（アタック） |
| `card.frame.skill` | カード枠（スキル） |
| `card.frame.power` | カード枠（パワー） |
| `card.frame.status` | カード枠（状態異常） |
| `card.frame.curse` | カード枠（呪い） |
| `card.cost` | コストの宝石 |
| `card.panel` | カードの文章欄 |

### 演出の種類（vfx.json の fx）

| 値 | 意味 |
| --- | --- |
| `flash` | 白く光る |
| `shake` | 左右に揺れる |
| `lunge` | 手前に迫る |
| `glow` | 光の縁取り |
| `dissolve` | 消える |
| `screenShake` | 画面全体が揺れる |
| `vignette` | 画面の縁に色 |
| `fly` | 上へ飛ぶ（カード） |

### 効果音の場面（audio.json → se）

| 値 | 意味 |
| --- | --- |
| `click` | ボタン |
| `cardPlay` | カードを使う |
| `draw` | カードを引く |
| `shuffle` | シャッフル |
| `hit` | 敵に命中 |
| `playerHit` | 主人公が被弾 |
| `block` | ブロックを得る |
| `blocked` | ブロックで防いだ |
| `buff` | 強化 |
| `debuff` | 弱体 |
| `heal` | 回復 |
| `death` | 敵が倒れる |
| `victory` | 勝利 |
| `defeat` | 敗北 |
| `coin` | ゴールド |
| `relic` | レリック |
| `upgrade` | 強化（焚き火） |
| `turn` | ターンの切り替え |
| `enemyAttack` | 敵の攻撃 |
| `potion` | ポーションを使う |

### 音楽の場面（audio.json → bgm）

| 値 | 意味 |
| --- | --- |
| `TITLE` | タイトル |
| `ORIGINSELECT` | 出自選択 |
| `CHARSELECT` | 主人公選択 |
| `MAP` | マップ |
| `REWARD` | 報酬・宝箱 |
| `REST` | 焚き火 |
| `SHOP` | ショップ |
| `EVENT` | イベント（？） |
| `RESULT` | 結果 |
| `battle` | 通常戦闘 |
| `elite` | エリート戦 |
| `boss` | ボス戦 |
