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
2. 大きく表示される **声道図** の上で、顎・舌・舌尖・唇・喉頭の5つの丸いつまみを直接ドラッグ（またはキーボードの `Tab`＋矢印キー）して調整でき、2回タップ（または `Enter`）で中立に戻せます。図の下の **響き（歌唱フォルマント）** スライダーで喉頭管の狭めを調整します。
3. **母音チップ**（または **母音図** 上の記号）を1回タップすると **目標母音** に設定され、母音図上に目標への矢印と最も近づく動かし方の上位2件の助言が表示されます。もう一度タップ（または長押し）するとその母音の形を読み込みます。感度矢印・伝達関数・8本の調音スライダー・音源設定は **詳細** 折りたたみ内に収めています。
4. **今を保存** と **目標と比べる** で「A（今）」と「B（目標）」を声道図・母音図・伝達関数に重ね表示し、**聞き比べ** ボタンで音を切り替えられます。
5. 上部の **録音** ボタンからマイク録音（最長 10 秒）または音声ファイル（WAV / MP3 / M4A 等）を読み込むと、母音図上にフォルマント軌跡と代表点が表示され、声道形状を逆推定して自動で A に保存します。続けて目標母音を選ぶと B にそのプリセットが入り、そのまま比較と調整提案につながります。録音・読込データは端末内でのみ処理し、外部へ送信しません。

### テスト実行（Node.js 18+）

```bash
node --test tests/*.test.js
```

### プリセットの数値最適化

`js/presets.json` には仮プリセットが入っています。公表フォルマント基準値へ Nelder-Mead 法で最適化したプリセットを再生成するには次を実行します。

```bash
node tools/make-presets.mjs
```

## モデルの概要と出典

### 1. 調音モデル（`js/articulator.js`）
- 正中矢状断の外壁（咽頭後壁・軟口蓋・硬口蓋・上唇）を固定曲線とし、外壁に垂直な40本のグリッド線上の距離 $d_i$ を8つの1次元正規化パラメータ（$-1 \sim +1$、$0$ が中立）から計算します。
- $d_i \ge d_{\min} = 0.05\text{ cm}$ および湾曲部曲率半径未満へのクランプにより、舌輪郭と外壁の交差・反転を防ぎます。下限付近の区間は声道図上で警告表示します。
- 区間長 $l_i$ は中立時の固定参照中心線から算出するため、舌・顎・唇開き・喉頭管を動かしても声道長はずれず、**喉頭の高さ** と **唇の突き出し** だけで伸縮します（男声基準 $17.5\text{ cm}$・最大約 $19.4\text{ cm}$、女声基準 $14.5\text{ cm}$）。
- 奥舌の狭め位置は $u_c = 0.40$（上咽頭・軟口蓋奥）まで後退でき、咽頭補償窓との重なりを避けつつ $d_0$ に比例した狭め量で約 $0.3\text{ cm}^2$ まで絞れます。舌尖の窓には唇除外窓を掛け、唇面積への干渉を防ぎます。
- 断面積は部位ごとの係数を滑らかに変化させた Heinz & Stevens 型のべき乗則で計算し、$A_i \ge A_{\min} = 0.02\text{ cm}^2$ を保証します。
  $$A_i = \alpha_i \, d_i^{\beta_i}$$
  - 出典: Heinz, J. M. & Stevens, K. N. (1965). *On the relations between lateral cineradiographs, area functions, and acoustic spectra of speech.* Proc. 5th ICA, A44.
- 喉頭管は長さ約 $2.5\text{–}3.0\text{ cm}$・中立断面積約 $1.0\text{ cm}^2$ とし、狭め時に出口直上（$u \approx 0.15\text{–}0.18$）の下咽頭のみを局所拡張して下端の音響アドミタンスを補償することで、F1/F2 の変動を $\pm 5\%$ 以内に抑えつつ $2.5\text{–}3.5\text{ kHz}$ 帯（歌唱フォルマント）を強調します。
  - 出典: Sundberg, J. (1974). *Articulatory interpretation of the "singing formant".* JASA, 55(4), 838–844.

### 2. 音響計算（`js/acoustics.js`）
- 周波数領域（$0 \sim 5000\text{ Hz}$、既定 $10\text{ Hz}$ 刻み）の損失付き伝送線路チェイン行列法を用います。各区間（長さ $l_i$、断面積 $A_i$、周長 $S_i = 2\sqrt{\pi A_i}$）の単位長さあたりの直列インピーダンス $z(\omega)$ と並列アドミタンス $y(\omega)$ は次式です（音速 $c = 350\text{ m/s}$、密度 $\rho = 1.14\text{ kg/m}^3$）。
  $$z(\omega) = \frac{S_i}{A_i^2}\sqrt{\frac{\rho \mu \omega}{2}} + j\omega \frac{\rho}{A_i}$$
  $$y(\omega) = S_i \frac{\eta - 1}{\rho c^2}\sqrt{\frac{\lambda_T \omega}{2 c_p \rho}} + j\omega \frac{A_i}{\rho c^2} + \frac{S_i}{Z_w(\omega)}, \quad Z_w(\omega) = b_w + j\left(\omega m_w - \frac{k_w}{\omega}\right)$$
- 体積速度伝達関数は $H_U(\omega) = U_L / U_G = 1 / (C Z_{\text{rad}} + D)$、距離 $r$ の放射音圧伝達関数は $H_P(\omega) = P_r / U_G = H_U(\omega) \cdot j\omega \rho / (\Omega r)$ です。表示・音声合成用には、放射フィルタ係数の大きさが基準周波数 $500\text{ Hz}$ で $1$（$0\text{ dB}$）になる定数（当該モデルの立体角 $\Omega$ を使用）で正規化します。
- 出典:
  - Flanagan, J. L. (1972). *Speech Analysis, Synthesis and Perception* (2nd ed.). Springer-Verlag.
  - Sondhi, M. M. (1974). *Model for wave propagation in a lossy vocal tract.* JASA, 55(5), 1070–1075.
  - Ishizaka, K., French, J. C. & Flanagan, J. L. (1975). *Direct determination of vocal tract wall impedance.* JASA, 57(3), 705–713.
  - Sondhi, M. M. & Schroeter, J. (1987). *A hybrid time-frequency domain articulatory speech synthesizer.* IEEE Trans. ASSP, 35(7), 955–967.

### 3. 口唇放射インピーダンス（`js/acoustics.js`）
- 唇開口面積 $A_L$ から等価半径 $a = \sqrt{A_L / \pi}$ を求めます。
- **無限バッフル内の円形ピストン（既定）**:
  $$Z_{\text{rad}}(\omega) = \frac{\rho c}{A_L}\left[ \left(1 - \frac{2 J_1(2ka)}{2ka}\right) + j \frac{2 H_1(2ka)}{2ka} \right]$$
  Bessel 関数 $J_1$ と Struve 関数 $H_1$ をべき級数で厳密計算します（Morse & Ingard 1968; Kinsler et al.）。
- **球バッフル近似（オプション）**: 並列抵抗 $R_{\text{rad}} = \rho c / A_L$ と並列イナータンス $L_{\text{rad}} = 0.72 \rho / (\pi a)$ の並列 $R$-$L$ 近似です。高域（$ka \gg 1$）で実部が物理的極限 $\rho c / A_L$ に漸近し、低域リアクタンスが頭部球の端補正 $0.72 a$ に一致します（Flanagan 1972; Chalker & Mackerras 1985）。

### 4. フォルマント抽出・感度計算・声門音源（`js/formants.js`, `js/sensitivity.js`, `js/glottalSource.js`, `js/audio.js`）
- フォルマント F1〜F4 は $|H_U(f)|$ の極大付近で $1/|H_U(f)|^2$ に放物線補間を当てて算出します。F1 下限 $150\text{ Hz}$ を含む帯域妥当性チェック、F2 等が裾に埋もれて「肩」になった際の2階差分による肩検出、およびスライダー連続操作時の前回値との順序保存対応付けにより番号ずれを防ぎます。
- 感度計算（`js/sensitivity.js`）は基準値と摂動値で同じ周波数刻み（既定 $10\text{ Hz}$）を用いて数値微分します。
- 声門音源は Rosenberg (1971) 型の多項式パルス（開放率 $O_q$・スペクトル傾斜可変）をフーリエ級数展開し、各倍音 $k f_0$ に放射込み伝達関数を掛けた Web Audio `PeriodicWave` の2系統クロスフェードで再生します。
  - 出典: Rosenberg, A. E. (1971). *Effect of glottal pulse shape on the quality of natural vowels.* JASA, 49(2B), 583–590.

### 5. 音声解析・声道形状の逆推定（`js/voiceAnalysis.js`）
- **基本周波数 $f_0$ 推定**: 40 ms 窓の YIN 法（de Cheveigné & Kawahara 2002）で周期性を判定し、無音・無声区間を除外して放物線補間により $f_0$ を求めます。
- **フォルマント推定**: アンチエイリアシング付き窓付き sinc リサンプラでダウンサンプル（男声 10 kHz / 女声 11 kHz）した後、プリエンファシス（約 +6 dB/oct）、25 ms ハミング窓、自己相関法 LPC（Levinson-Durbin、次数は男声 12 / 女声 10）、Aberth-Ehrlich 法による複素多項式求根を行い、帯域幅と帯域妥当性で選別して F1〜F3 の時系列を得ます。
- **代表値と信頼度**: 近傍フレームの $f_0$・F1・F2 の相対変動が小さい安定区間を抽出し、その中央値を代表値にします。$f_0 \ge 350\text{ Hz}$、有声フレーム数が少ない、または F1/F2 のばらつきが大きい場合は「信頼度: 低」と理由を表示します。
- **声道形状の逆推定**: 母音図上の最近傍母音プリセットを初期値とし、正則化付き Nelder-Mead 法（喉頭の高さ・唇の突き出し・喉頭管への正則化を強めに設定）を分割実行（メインスレッドを長時間ブロックしない非同期チャンク実行）して代表 F1〜F3 に近づく調音パラメータを求めます。
- **制約事項**:
  - **高い声での不安定さ**: 女声高音域など $f_0$ が高い声（目安 350 Hz 以上）では倍音間隔が広がるため、フォルマント推定が不安定になりやすくなります。
  - **逆推定の非一意性**: 同じ F1〜F3 を生み出す声道形状は一意に決まらないため、表示される声道形状はあくまで「推定」です。
  - **マイク録音の動作環境**: ブラウザのセキュリティ仕様により、`getUserMedia` によるマイク録音は **HTTPS 環境**（GitHub Pages 等）または `localhost` でのみ動作します。埋め込みフレーム（iframe）や権限拒否・非対応環境ではマイクボタンを無効化して理由を表示します（音声ファイル読込はそのまま利用できます）。

## 母音基準データの出典（`js/vowelData.js`）

原典の表番号・ページを確認できた一次データのみ収録し、同一母音での男女間の出典混在をなくしています。Bark 変換は Traunmüller (1990) を採用しています。

| 対象母音 | 声種 | 出典（表番号・ページ） |
| :--- | :--- | :--- |
| 日本語 `/a i ɯ e o/` | 男声・女声 | Yazawa, K. & Kondo, M. (2019). *Acoustic characteristics of Japanese short and long vowels: Formant displacement effect revisited.* Proc. 19th ICPhS, Melbourne, pp. 671–675, **Table 3**.（短母音中央時点平均 F1/F2、F3 未収録） |
| 合唱 `[i e ɛ a o u y ø]` | 男声・女声 | Sendlmeier, W. F. & Seebode, J. (2006). *Formantkarten des deutschen Vokalsystems.* TU Berlin, **Tabelle 1**（オンライン資料・頁番号なし）.（標準ドイツ語長母音 `/iː eː ɛː aː oː uː yː øː/`、男性69名・女性58名平均 F1/F2、F3 未収録） |
| 合唱 `[œ]` | 男声・女声 | Pätzold, M. & Simpson, A. P. (1997). *Acoustic analysis of German vowels in the Kiel Corpus of Read Speech.* AIPUK 32, Universität Kiel, pp. 215–247, **Table 4 (p. 229)**.（男性11名・女性11名平均 F1/F2、F3 は二次引用間で不一致のため `null`） |
| 合唱 `[ɑ ɔ]` | 男声・女声 | Peterson, G. E. & Barney, H. L. (1952). *Control methods used in a study of the vowels.* JASA, 24(2), pp. 175–184, **Table II (p. 183)**.（アメリカ英語 `/hVd/`、男性33名・女性28名平均 F1/F2/F3） |
| 合唱 `[ə]` | 女声 | Flemming, E. & Johnson, S. (2007). *Rosa's roses: reduced vowels in American English.* JIPA, 37(1), pp. 83–96, **Table 5 (p. 90)**.（英語語末非休止前 *Rosa's*、女性話者平均 F1=556 Hz / F2=1791 Hz、F3 未収録） |

### 別系列（参考表示のみ）と未収録項目
- **基本母音（参考系列 `CARDINAL_VOWELS`）**: Catford, J. C. (1988). *A Practical Introduction to Phonetics.* Oxford University Press, **p. 161**。単一音声学者による極端な周辺母音（男声域）であり成人男性集団の代表値ではないため、プリセット最適化や最近傍判定の対象から分離し、母音図上でチェックを入れたときだけ小さな灰色丸で参考表示します。
- **男声 `[ə]`**: 成人男性の一次平均値表を確認できなかったため基準値は `null`（未収録）とし、中立形状を仮プリセットとしています。
- **出典の整理メモ**:
  - Hirahara & Akahane-Yamada (2004, Proc. 18th ICA, pp. 3287–3290) は話者数表と散布図が中心であり、成人男女5母音の数値表を原典上で確認できなかったため、数値表が明示されている Yazawa & Kondo (2019) Table 3 を採用しました。
  - Flemming (2009, pp. 78–95, p. 83 本文) の女声 665/1772 Hz は休止前（prepausal）の語末 schwa（*Rosa*）で休止前開口により F1 が高めになるため、より中舌中央に近い Flemming & Johnson (2007) Table 5 (p. 90) の非休止前語末 schwa（556/1791 Hz）を採用しました。

## ディレクトリ構成

- `index.html`: メイン画面
- `css/style.css`: ライト/ダーク対応・レスポンシブスタイル（スマホ1列〜PC2列・安全領域対応）
- `js/articulator.js`: 調音モデル（DOM非依存）
- `js/anatomy.js`: 正中矢状断の解剖ジオメトリ計算（DOM非依存）
- `js/tractInteraction.js`: 声道図つまみの直接操作・キーボード操作（純粋計算＋Canvas制御）
- `js/acoustics.js`: 損失付き伝送行列・口唇放射計算（DOM非依存）
- `js/formants.js`: 放物線補間・肩検出・連続性追跡付きフォルマント抽出（DOM非依存）
- `js/vowelData.js`: 母音基準データ・基本母音参考系列・Bark 変換・最近傍探索（DOM非依存）
- `js/optimizer.js`: Nelder-Mead プリセット最適化（DOM非依存）
- `js/sensitivity.js`: 数値微分による感度ベクトル・日本語調整提案（DOM非依存）
- `js/glottalSource.js`: Rosenberg 声門音源・音名変換（DOM非依存）
- `js/voiceAnalysis.js`: YIN f0 推定・自己相関 LPC フォルマント解析・分割実行 Nelder-Mead 逆推定・テスト用数値合成（DOM非依存）
- `js/presets.json` / `js/presets.js`: 母音プリセットデータとローダ
- `js/audio.js`: Web Audio API 倍音加算合成エンジン
- `js/renderTract.js` / `js/renderSpectrum.js` / `js/renderVowelChart.js`: 高DPI Canvas 描画（解剖学的正中矢状断・重なり回避ラベル・録音軌跡）
- `js/app.js`: UI コントローラ（マイク録音・ファイル読込・A/B 自動連携を含む）
- `tools/make-presets.mjs`: プリセット最適化生成スクリプト
- `tests/*.test.js`: `node --test` 用ユニットテスト（`acoustics` / `anatomy` / `articulator` / `formants` / `vowelData` / `voiceAnalysis`）
- `package.json`: ES Modules 指定（`"type": "module"`・外部依存なし）

## ライセンス

[MIT License](./LICENSE)

## 公開手順

`develop` に push する前に `node tools/stamp-version.mjs` を実行し、`index.html` の CSS・JS 参照と import map のバージョン番号を更新する（GitHub Pages のキャッシュで新旧のファイルが混ざるのを防ぐ）。
