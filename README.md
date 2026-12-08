# 発声シミュレータ（Web・段階1）

合唱指導で母音を修正するときに「どこをどう動かすと声道の形・フォルマント・響きがどう変わるか」をスマートフォン画面と音声で示すための静的 Web アプリです。外部ライブラリ・ビルド工程・CDN を使わず、GitHub Pages でそのまま公開できます。

## 使い方

### ブラウザで開く
ES Modules と `fetch` を使うため、ローカル HTTP サーバー経由で `index.html` を開いてください。

```bash
python3 -m http.server 8000
# ブラウザで http://localhost:8000/ を開く
```

1. 上部の **男声 / 女声** を選び、**再生** ボタンを押すと現在の声道形状の音が出ます（iOS の自動再生制限に合わせ、再生ボタンを押すまで鳴りません）。
2. **母音プリセット** または **③ 母音図** の母音記号をタップすると、その母音の調音状態を読み込みます。
3. 下部の **8つの1次元スライダー** で顎・舌・唇・喉頭・喉頭管を動かすと、声道図・伝達関数・母音図・音声が連動します。
4. **目標母音** を選ぶと、母音図上に目標への矢印と各スライダーの感度矢印が表示され、最も近づく動かし方の上位2件を日本語で提案します。
5. **A/B 比較** で「A（今の歌い方）」と「B（直した後）」を保存すると、3つの図に重ね表示し、ボタンで音を切り替えて聞き比べられます。

### テスト実行（Node.js 18+）

```bash
node --test tests/*.test.js
```

### プリセットの数値最適化

初期状態では `js/presets.json` に仮プリセットが入っています。公表フォルマント基準値へ Nelder–Mead 法で最適化したプリセットを再生成するには次を実行します。

```bash
node tools/make-presets.mjs
```

## モデルの概要と採用した式の出典

### 1. 調音モデル（`js/articulator.js`）
- 正中矢状断の外壁（咽頭後壁〜軟口蓋〜硬口蓋〜上唇）を固定曲線とし、外壁に垂直な40本のグリッド線上の距離 $d_i$ を8つの1次元正規化パラメータ（$-1 \sim +1$、$0$ が中立）から計算します。
- $d_i \ge d_{\min} = 0.05\text{ cm}$ および湾曲部曲率半径未満へのクランプにより、舌輪郭と外壁の交差・反転を防ぎます。下限付近の区間は声道図上で警告表示します。
- 唇の突き出しと喉頭の高さに応じて声道長が伸縮します。声種の基準声道長は男声 $17.5\text{ cm}$、女声 $14.5\text{ cm}$ です。
- 断面積は部位ごとの係数を滑らかに変化させた Heinz & Stevens 型のべき乗則で計算し、$A_i \ge A_{\min} = 0.02\text{ cm}^2$ を保証します。
  $$A_i = \alpha_i \, d_i^{\beta_i}$$
  - 出典: Heinz, J. M. & Stevens, K. N. (1965). *On the relations between lateral cineradiographs, area functions, and acoustic spectra of speech.* Proc. 5th ICA, A44.
- 喉頭管（喉頭蓋上部）の狭めと直上咽頭の拡張による 2.5〜3.5 kHz 帯の強調は Sundberg (1974) に基づきます。
  - 出典: Sundberg, J. (1974). *Articulatory interpretation of the "singing formant".* JASA, 55(4), 838–844.

### 2. 音響計算（`js/acoustics.js`）
- 周波数領域（$0 \sim 5000\text{ Hz}$、既定 $10\text{ Hz}$ 刻み）の損失付き伝送線路チェイン行列法を用います。各区間（長さ $l_i$、断面積 $A_i$、周長 $S_i = 2\sqrt{\pi A_i}$）の単位長さあたりの直列インピーダンス $z(\omega)$ と並列アドミタンス $y(\omega)$ は次式です（音速 $c = 350\text{ m/s}$、密度 $\rho = 1.14\text{ kg/m}^3$）。
  $$z(\omega) = \frac{S_i}{A_i^2}\sqrt{\frac{\rho \mu \omega}{2}} + j\omega \frac{\rho}{A_i}$$
  $$y(\omega) = S_i \frac{\eta - 1}{\rho c^2}\sqrt{\frac{\lambda_T \omega}{2 c_p \rho}} + j\omega \frac{A_i}{\rho c^2} + \frac{S_i}{Z_w(\omega)}, \quad Z_w(\omega) = b_w + j\left(\omega m_w - \frac{k_w}{\omega}\right)$$
  - 伝搬定数 $\Gamma_i = \sqrt{z y}$、特性インピーダンス $Z_{c,i} = \sqrt{z / y}$ から各区間行列 $T_i$ を求め、声門から唇まで積 $T = T_1 T_2 \cdots T_N = \begin{bmatrix}A & B \\ C & D\end{bmatrix}$ を計算します。
  - 体積速度伝達関数は $H_U(\omega) = U_L / U_G = 1 / (C Z_{\text{rad}} + D)$、距離 $r$ の放射音圧伝達関数は $H_P(\omega) = P_r / U_G = H_U(\omega) \cdot j\omega \rho / (\Omega r)$ です。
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
- **球バッフル近似（オプション）**: 頭部球相当の端補正 $0.72a$・低周波放射抵抗 $(ka)^2/4$ を再現する並列 $R$-$L$ 近似（Flanagan 1972; Chalker & Mackerras 1985）。

### 4. フォルマント抽出と声門音源（`js/formants.js`, `js/glottalSource.js`, `js/audio.js`）
- フォルマント F1〜F4 は $|H_U(f)|$ の極大付近で $1/|H_U(f)|^2$ に放物線補間を当てて周波数と帯域幅を算出します。
- 声門音源は Rosenberg (1971) 型の多項式パルス（開放率 $O_q$・スペクトル傾斜可変）をフーリエ級数展開し、各倍音 $k f_0$ に放射込み伝達関数を掛けた Web Audio `PeriodicWave` の2系統クロスフェードで再生します。
  - 出典: Rosenberg, A. E. (1971). *Effect of glottal pulse shape on the quality of natural vowels.* JASA, 49(2B), 583–590.

## 母音基準データの出典（`js/vowelData.js`）

公表一次データを確認できた値のみ収録しています。Bark 変換は Traunmüller (1990) を採用しています。

| 対象母音 | 声種 | 出典 |
| :--- | :--- | :--- |
| 日本語 `/a i ɯ e o/` | 男声・女声 | Hirahara, T. & Akahane-Yamada, R. (2004). *Acoustic characteristics of Japanese vowels.* Proc. 18th ICA, Kyoto, 3287–3290.（F1/F2 中央時点平均、F3 未収録） |
| 合唱 `[i ɛ ɑ ɔ u]` | 男声・女声 | Peterson, G. E. & Barney, H. L. (1952). *Control methods used in a study of the vowels.* JASA, 24(2), 175–184, Table II.（F1/F2/F3） |
| 合唱 `[e a y]` | 男声・女声 | Sendlmeier, W. F. & Seebode, J. (2006). *Formantkarten des deutschen Vokalsystems.* TU Berlin.（標準ドイツ語 `/eː aː yː/` 平均 F1/F2） |
| 合唱 `[o ø œ]` | 男声 | Catford, J. C. (1988). *A Practical Introduction to Phonetics.* Oxford University Press, p. 161.（IPA 基本母音代表値 F1/F2） |
| 合唱 `[ø œ]` | 女声 | Pätzold, M. & Simpson, A. P. (1997). *Acoustic analysis of German vowels in the Kiel Corpus of Read Speech.* AIPUK 32, 215–247.（女声 `/øː œ/` 平均 F1/F2/F3） |
| 合唱 `[ə]` | 女声 | Flemming, E. (2009). *The phonetics of schwa vowels.* In: *Phonological Weakness in English*, Palgrave Macmillan, 78–95.（英語語末休止前の女声平均 F1/F2） |

### 公表基準値が未収録の項目
- **女声 `[o]`（単母音）**: 原著一次表の厳密数値を確認できなかったため基準値は `null`（未収録）とし、仮プリセットのみ提供しています。
- **男声 `[ə]`**: 実測公表一次データの平均値表を確認できなかったため基準値は `null`（未収録）とし、中立形状を仮プリセットとしています。

## ディレクトリ構成

- `index.html`: メイン画面
- `css/style.css`: ライト/ダーク対応・レスポンシブスタイル（360〜430 px スマホ〜PC対応）
- `js/articulator.js`: 調音モデル（DOM非依存）
- `js/acoustics.js`: 損失付き伝送行列・口唇放射計算（DOM非依存）
- `js/formants.js`: 放物線補間フォルマント抽出（DOM非依存）
- `js/vowelData.js`: 母音基準データ・Bark 変換・最近傍母音探索（DOM非依存）
- `js/optimizer.js`: Nelder–Mead プリセット最適化（DOM非依存）
- `js/sensitivity.js`: 数値微分による感度ベクトル・日本語調整提案（DOM非依存）
- `js/glottalSource.js`: Rosenberg 声門音源・音名変換（DOM非依存）
- `js/presets.json` / `js/presets.js`: 母音プリセットデータとローダ
- `js/audio.js`: Web Audio API 倍音加算合成エンジン
- `js/renderTract.js` / `js/renderSpectrum.js` / `js/renderVowelChart.js`: 高DPI Canvas 描画
- `js/app.js`: UI コントローラ
- `tools/make-presets.mjs`: プリセット最適化生成スクリプト
- `tests/*.test.js`: `node --test` 用ユニットテスト
- `package.json`: ES Modules 指定（`"type": "module"`・外部依存なし）

## ライセンス

[MIT License](./LICENSE)
