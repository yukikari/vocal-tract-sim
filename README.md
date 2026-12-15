# 発声シミュレータ

合唱指導で母音を修正するときに「どこをどう動かすと声道の形・フォルマント・響きがどう変わるか」をスマートフォン画面と音声で示す静的 Web アプリです。外部ライブラリ・ビルド工程・CDN を使わず、GitHub Pages でそのまま公開できます。

## 使い方

### ブラウザで開く
ES Modules と `fetch` を使うため、ローカル HTTP サーバー経由で `index.html` を開いてください。

```bash
python3 -m http.server 8000
# ブラウザで http://localhost:8000/ を開く
```

1. 上部の **男声 / 女声** を選び、**再生** ボタンを押すと現在の声道形状の音が出ます（iOS の自動再生制限に合わせ、再生ボタンを押すまで鳴りません）。
2. 大きく表示される **声道図** の上で、**顎・舌・唇** の3つの丸いつまみを直接ドラッグ（またはキーボードの `Tab`＋矢印キー）して母音を作ります（2回タップまたは `Enter` で中立に戻せます）。
   - **顎**：弧に沿って開閉（`jawOpen`）
   - **舌**：前後・上下の2方向（`tongueFrontBack`・`tongueHeight`）
   - **唇**：1方向で「横に引く」↔「丸める」（`lipRound`、内部では `lipOpen = -lipRound`・`lipProtrusion = +lipRound` に写像）
3. 声道図の下にある **響き** 欄で2つの音色要素を調整します。
   - **喉頭を下げる**（`larynxHeight`、`0`〜`-1`）：喉頭を下げると全体に暗く深い響きになります。
   - **歌唱フォルマント**（`epilarynxNarrow`）：喉頭の入口を狭めると 3 kHz 付近が強まり声が通ります。
4. 母音チップの上のセグメントで **歌い方の基準** を選びます（既定は **日本語(合唱)**）。
   - **日本語(話)**：日本語5母音の話し声基準値そのまま。
   - **日本語(合唱)**：話し声基準に喉頭低下分の補正（設計値 $\alpha=0.96$）を掛け、「う」を日本語「う」と独 `[u]` の間で補間（設計値 $w_u=0.70$）。$\alpha$・$w_u$ は **詳細** 内で変更できます。
   - **伊・羅**：出典確認済みの純粋母音 `[i e ɛ a ɔ u]`（ラテン語は `[i ɛ a ɔ u]`）に $\alpha=0.96$ を適用（原典未確認の `[o]` は非表示）。
   - **団**：**「この形を団の目標に保存」** で母音ごとに端末内（`localStorage`）へ保存した自団の目標を使えます。**「共有リンクをコピー」** で URL の `#hash`（短縮 base64url）に団の目標を入れたリンクを共有でき、開いた側のページ内確認バーから取り込めます。
5. **母音チップ**（または **母音図** 上の記号）を1回タップすると **目標母音** に設定され、母音図上に **許容楕円**（基本半径 0.35 Bark の設計値）が表示されます。音高（再生用スライダー、または録音した声の $f_0$ を優先）が高いときは口を開けた母音へ目標 $F_1$ と楕円半径が自動調整されます。現在点が楕円内に入ると「目標の範囲内」と表示され、外にあるときは最も近づく動かし方の上位2件を案内します。チップをもう一度タップ（または長押し）するとその形を読み込みます。
   - 母音図左上の **F1–F2 | 母音図** ボタンで、F1–F2 平面と IPA 母音図（台形）を切り替えられます（選択は端末内に保存）。
   - IPA 母音図上の点は $F_1 \cdot F_2$ と唇の丸めから換算した目安で、円唇と非円唇の組（例：`i`・`y`）は同じ点の左右に並べて表します。
6. **今を保存** と **目標と比べる** で「A（今）」と「B（目標）」を声道図・母音図・伝達関数に重ね表示し、**聞き比べ** ボタンで音を切り替えられます。
7. 上部の **録音** ボタンからマイク録音（最長 10 秒）または音声ファイル（WAV / MP3 / M4A 等）を読み込むと、母音図上にフォルマント軌跡と代表点が表示され、喉頭・喉頭管の現在値を保ったまま4本の母音パラメータを逆推定して自動で A に保存します。録音・読込データは端末内でのみ処理し、外部へ送信しません。
8. 数値・伝達関数・6本の調音スライダー（母音4本＋響き2本）・歌の目標設計値（$\alpha, w_u$）・音源設定・出典は **詳細** 折りたたみ内に収めています。

### テスト実行（Node.js 18+）

```bash
node --test tests/*.test.js
```

### プリセットの数値最適化

`js/presets.json` の各母音プリセットを、4本の母音パラメータ（`jawOpen`, `tongueFrontBack`, `tongueHeight`, `lipRound`；舌尖・喉頭・喉頭管は 0 固定）で Nelder-Mead 再最適化するには次を実行します。

```bash
node tools/make-presets.mjs
```

最適化では母音の分類（高さ・前後・円唇）をソフト制約として加え、音声学的に不自然な口の形を避けています。

**既知の限界：[ɔ] の F2**　この4パラメータ模型では、半広の舌位置のまま奥舌の上部（口蓋垂付近）だけを狭める形を作れないため、[ɔ] の F2 は目標（男声 840 Hz）より 16〜28% 高く出ます。F1 は目標どおりです。F2 を下げようとして舌を強く持ち上げると [o] や [u] に近い形になるので、図として正しい舌の低さを優先しています。

## モデルの概要と出典

### 1. 調音モデル（`js/articulator.js`, `js/presets.js`）
- 内部モデル（`js/articulator.js`）は正中矢状断の外壁（咽頭後壁・軟口蓋・硬口蓋・上唇）を固定曲線とし、外壁に垂直な40本のグリッド線上の距離 $d_i$ を8つの1次元正規化パラメータ（$-1 \sim +1$、$0$ が中立）から計算します。
- UI・プリセット・逆推定では、母音を作る4本（`jawOpen`, `tongueFrontBack`, `tongueHeight`, `lipRound`）と響き2本（`larynxHeight`, `epilarynxNarrow`）の計6本を扱い、`tongueTipHeight = 0`、`lipOpen = -lipRound`、`lipProtrusion = +lipRound` に写像します。古い8パラメータ形式のデータも `lipRound = (lipProtrusion - lipOpen) / 2` で復元できます。
- $d_i \ge d_{\min} = 0.05\text{ cm}$ および湾曲部曲率半径未満へのクランプにより、舌輪郭と外壁の交差・反転を防ぎます。下限付近の区間は声道図上で警告表示します。
- 区間長 $l_i$ は中立時の固定参照中心線から算出するため、舌・顎・唇開き・喉頭管を動かしても声道長はずれず、**喉頭の高さ** と **唇の突き出し** だけで伸縮します（男声基準 $17.5\text{ cm}$・最大約 $19.4\text{ cm}$、女声基準 $14.5\text{ cm}$）。
- 断面積は部位ごとの係数を滑らかに変化させた Heinz & Stevens 型のべき乗則で計算し、$A_i \ge A_{\min} = 0.02\text{ cm}^2$ を保証します。
  $$A_i = \alpha_i \, d_i^{\beta_i}$$
  - 出典: Heinz, J. M. & Stevens, K. N. (1965). *On the relations between lateral cineradiographs, area functions, and acoustic spectra of speech.* Proc. 5th ICA, A44.
- 喉頭管は長さ約 $2.5\text{–}3.0\text{ cm}$・中立断面積約 $1.0\text{ cm}^2$ とし、狭め時に出口直上（$u \approx 0.15\text{–}0.18$）の下咽頭のみを局所拡張して下端の音響アドミタンスを補償することで、F1/F2 の変動を $\pm 5\%$ 以内に抑えつつ $2.5\text{–}3.5\text{ kHz}$ 帯（歌唱フォルマント）を強調します。
  - 出典: Sundberg, J. (1974). *Articulatory interpretation of the "singing formant".* JASA, 55(4), 838–844.

### 2. 歌の目標母音・音高追従（`js/singingTargets.js`）
- **日本語（合唱）の基準補正（目安・設計値）**：喉頭低下による声道伸長（Sundberg & Nordström 1976; Story, Titze & Hoffman 1996）と日本語 `/u/` の非円唇性（Okada 1999）に基づき、話し声基準に $\alpha = 0.96$ を掛け、「う」を日本語「う」と独 `[u]` の間で $w_u = 0.70$ で補間します。
- **高音域の $F_1$ 追従**：ソプラノ等の $R_1:f_0$ チューニング（Joliveau, Smith & Wolfe 2004a, 2004b; Titze 2008; Garnier et al. 2010）に基づき、$f_0 \le 1100\text{ Hz}$ の範囲で $F_{1,\text{target}} = \text{smoothmax}(F_{1,\text{base}}, 1.08 f_0; 50\text{ Hz})$ として目標を口開き方向へ動かし、$1100\text{ Hz}$ を超えたら追従を止めます。
- **許容楕円（設計値）**：基本半径を F1・F2 とも $0.35\text{ Bark}$ とし、$f_0 > F_{1,\text{base}}$ の領域では $f_0 / F_{1,\text{base}}$ 倍まで広げます（上限 2 倍）。
- **団の目標**：合唱におけるセクション内の F1・F2 統一（Ternström & Sundberg 1989; Ternström 2003）を支援するため、任意の声道形状を母音ごとに保存し、短縮 base64url の `#hash` リンクで共有できます。

### 3. 音響計算・口唇放射（`js/acoustics.js`）
- 周波数領域（$0 \sim 5000\text{ Hz}$、既定 $10\text{ Hz}$ 刻み）の損失付き伝送線路チェイン行列法（粘性・熱伝導・軟組織壁インピーダンス）と、無限バッフル内円形ピストン（Bessel $J_1$ / Struve $H_1$）または球バッフル並列 $R$-$L$ 近似による口唇放射インピーダンスを計算します。
- 出典: Flanagan (1972); Sondhi (1974); Ishizaka, French & Flanagan (1975); Sondhi & Schroeter (1987); Morse & Ingard (1968); Chalker & Mackerras (1985).

### 4. フォルマント抽出・感度計算・声門音源（`js/formants.js`, `js/sensitivity.js`, `js/glottalSource.js`, `js/audio.js`）
- フォルマント F1〜F4 は $|H_U(f)|$ の極大付近で $1/|H_U(f)|^2$ に放物線補間を当てて算出し、肩検出と連続性追跡で番号ずれを防ぎます。
- 感度計算（`js/sensitivity.js`）は母音用4パラメータについて基準値と同じ周波数刻みで数値微分します。
- 声門音源は Liljencrants–Fant（LF）モデルの流量微分波形 $E(t)$ を Fant (1995) の単一パラメータ $R_d$（$0.3 \sim 2.7$、既定 $1.0$）で制御し、1周期 DFT から流量スペクトル $U_k = E_k / (j \cdot 2\pi k)$ を得て Web Audio `PeriodicWave` の2系統クロスフェードで再生します（スペクトル傾斜スライダーも併用可）。
  - 出典: Fant, G., Liljencrants, J. & Lin, Q. (1985). *A four-parameter model of glottal flow.* STL-QPSR, 26(4), 1–13; Fant, G. (1995). *The LF-model revisited. Transformations and frequency domain analysis.* STL-QPSR, 36(2-3), 119–156.

### 5. 音声解析・声道形状の逆推定（`js/voiceAnalysis.js`）
- 40 ms 窓の YIN 法（de Cheveigné & Kawahara 2002）による $f_0$ 推定、ダウンサンプル＋プリエンファシス＋自己相関法 LPC＋Aberth-Ehrlich 求根による F1〜F3 抽出、安定区間の中央値と信頼度判定を行います。
- 声道形状の逆推定は、現在の UI の喉頭・喉頭管の値を保ち、舌尖を 0 に固定した4パラメータの正則化付き Nelder-Mead 法（非同期チャンク実行）で求めます。
- 制約事項：高い声（$f_0 \ge 350\text{ Hz}$）では倍音間隔が広がり推定が不安定になりやすく、同じ F1〜F3 を生む声道形状は一意ではありません。マイク録音は HTTPS または `localhost` でのみ動作します。

## 母音基準データの出典（`js/vowelData.js`）

原典の表番号・ページを確認できた一次データのみ収録し、同一母音での男女間の出典混在をなくしています。Bark 変換は Traunmüller (1990) を採用しています。

| 対象母音 | 声種 | 出典（表番号・ページ） |
| :--- | :--- | :--- |
| 日本語 `/a i ɯ e o/` | 男声・女声 | Yazawa, K. & Kondo, M. (2019). *Acoustic characteristics of Japanese short and long vowels: Formant displacement effect revisited.* Proc. 19th ICPhS, Melbourne, pp. 671–675, **Table 3**.（短母音中央時点平均 F1/F2、F3 未収録） |
| 合唱 `[i e ɛ a u y ø]` | 男声・女声 | Sendlmeier, W. F. & Seebode, J. (2006). *Formantkarten des deutschen Vokalsystems.* TU Berlin, **Tabelle 1**（オンライン資料・頁番号なし）.（標準ドイツ語長母音、男性69名・女性58名平均 F1/F2、F3 未収録） |
| 合唱 `[œ]` | 男声・女声 | Pätzold, M. & Simpson, A. P. (1997). *Acoustic analysis of German vowels in the Kiel Corpus of Read Speech.* AIPUK 32, Universität Kiel, pp. 215–247, **Table 4 (p. 229)**.（男性11名・女性11名平均 F1/F2、F3 未確定のため `null`） |
| 合唱 `[ɑ ɔ]` | 男声・女声 | Peterson, G. E. & Barney, H. L. (1952). *Control methods used in a study of the vowels.* JASA, 24(2), pp. 175–184, **Table II (p. 183)**.（アメリカ英語 `/hVd/`、男性33名・女性28名平均 F1/F2/F3） |
| 合唱 `[ə]` | 女声 | Flemming, E. & Johnson, S. (2007). *Rosa's roses: reduced vowels in American English.* JIPA, 37(1), pp. 83–96, **Table 5 (p. 90)**.（英語語末非休止前 *Rosa's*、女性話者平均 F1=556 Hz / F2=1791 Hz、F3 未収録） |

### 別系列（参考表示のみ）と未収録項目
- **基本母音（参考系列 `CARDINAL_VOWELS`）**: Catford, J. C. (1988). *A Practical Introduction to Phonetics.* Oxford University Press, **p. 161**。参考表示専用で、プリセット最適化や最近傍判定には使いません。
- **合唱 `[o]`**: Sendlmeier & Seebode (2006) 原典 PDF の表および代替一次出典の表で男女双方の値を直接確認できなかったため `null`（未収録）とし、伊・羅モードでは非表示としています。
- **男声 `[ə]`**: 成人男性の一次平均値表を確認できなかったため `null`（未収録）とし、中立形状を仮プリセットとしています。

## ディレクトリ構成

- `index.html`: メイン画面
- `css/style.css`: ライト/ダーク対応・レスポンシブスタイル（スマホ1列〜PC2列・安全領域対応）
- `js/articulator.js`: 調音モデル（内部8パラメータ・DOM非依存）
- `js/anatomy.js`: 正中矢状断の解剖ジオメトリ計算（DOM非依存）
- `js/tractInteraction.js`: 声道図の3つまみ（顎・舌・唇）直接操作・キーボード操作
- `js/acoustics.js`: 損失付き伝送行列・口唇放射計算（DOM非依存）
- `js/formants.js`: 放物線補間・肩検出・連続性追跡付きフォルマント抽出（DOM非依存）
- `js/vowelData.js`: 母音基準データ・基本母音参考系列・Bark 変換・最近傍探索（DOM非依存）
- `js/ipaChart.js`: IPA 母音台形の座標系・正準位置・Bark 空間アフィン換算・楕円写像（DOM非依存）
- `js/singingTargets.js`: 歌の目標母音・音高追従・許容楕円・団の目標保存/base64url共有（DOM非依存）
- `js/optimizer.js`: 4パラメータ Nelder-Mead プリセット最適化（DOM非依存）
- `js/sensitivity.js`: 4パラメータ数値微分による感度ベクトル・日本語調整提案（DOM非依存）
- `js/glottalSource.js`: Liljencrants–Fant（LF）声門音源（$R_d$ パラメータ化）・音名変換（DOM非依存）
- `js/voiceAnalysis.js`: YIN $f_0$ 推定・自己相関 LPC フォルマント解析・4パラメータ分割実行逆推定（DOM非依存）
- `js/presets.json` / `js/presets.js`: 母音プリセットデータと UI パラメータ変換・ローダ
- `js/audio.js`: Web Audio API 倍音加算合成エンジン
- `js/renderTract.js` / `js/renderSpectrum.js` / `js/renderVowelChart.js`: 高DPI Canvas 描画（許容楕円・録音軌跡対応）
- `js/app.js`: UI コントローラ
- `tools/make-presets.mjs`: 4パラメータ プリセット最適化生成スクリプト
- `tests/*.test.js`: `node --test` 用ユニットテスト（`acoustics` / `anatomy` / `articulator` / `formants` / `glottalSource` / `ipaChart` / `singingTargets` / `vowelData` / `voiceAnalysis`）
- `package.json`: ES Modules 指定（`"type": "module"`・外部依存なし）

## ライセンス

[MIT License](./LICENSE)

## 公開手順

`develop` に push する前に `node tools/stamp-version.mjs` を実行し、`index.html` の CSS・JS 参照と import map のバージョン番号を更新する（GitHub Pages のキャッシュで新旧のファイルが混ざるのを防ぐ）。
