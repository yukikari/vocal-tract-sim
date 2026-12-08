/**
 * 調音モデル（DOM非依存の純粋モジュール）
 *
 * 8つの1次元正規化パラメータ（-1 〜 +1, 0が中立）から、
 * 正中矢状断の外壁曲線に垂直な40本のグリッド線上の距離 d_i と
 * 断面積 A_i = alpha_i * d_i^(beta_i)（Heinz & Stevens 1965 型）、
 * および固定参照中心線に基づく区間長 l_i を計算する。
 */

export const NUM_SECTIONS = 40;
export const D_MIN_CM = 0.05;
export const A_MIN_CM2 = 0.02;
export const NEAR_CLOSURE_CM = 0.12;

export const VOICE_TYPES = Object.freeze({
  male: Object.freeze({
    id: 'male',
    label: '男声',
    baseLengthCm: 17.5,
    lengthScale: 1.0,
    widthScale: 1.0,
    f0Min: 65.41,      // C2
    f0Max: 392.0,      // G4
    f0Default: 130.81, // C3
  }),
  female: Object.freeze({
    id: 'female',
    label: '女声',
    baseLengthCm: 14.5,
    lengthScale: 14.5 / 17.5,
    widthScale: 0.88,
    f0Min: 196.0,      // G3
    f0Max: 1046.5,     // C6
    f0Default: 261.63, // C4
  }),
});

export const PARAM_SPECS = Object.freeze([
  {
    key: 'jawOpen',
    label: '顎の開き',
    shortLabel: '顎',
    lowLabel: '閉じる',
    highLabel: '開く',
    color: '#e11d48',
    incText: '顎をもっと開く',
    decText: '顎を少し閉じる',
  },
  {
    key: 'tongueFrontBack',
    label: '舌体の前後位置',
    shortLabel: '舌前',
    lowLabel: '奥',
    highLabel: '前',
    color: '#2563eb',
    incText: '舌を前へ出す',
    decText: '舌を奥へ引く',
  },
  {
    key: 'tongueHeight',
    label: '舌体の高さ',
    shortLabel: '舌高',
    lowLabel: '低い',
    highLabel: '高い',
    color: '#0891b2',
    incText: '舌を高く上げる（狭める）',
    decText: '舌を低く下げる',
  },
  {
    key: 'tongueTipHeight',
    label: '舌尖の高さ',
    shortLabel: '舌尖',
    lowLabel: '下げる',
    highLabel: '上げる',
    color: '#7c3aed',
    incText: '舌先を上げる',
    decText: '舌先を下げる',
  },
  {
    key: 'lipOpen',
    label: '唇の開き',
    shortLabel: '唇開',
    lowLabel: 'すぼめる',
    highLabel: '開く',
    color: '#d97706',
    incText: '唇を大きく開く',
    decText: '唇をすぼめる（狭める）',
  },
  {
    key: 'lipProtrusion',
    label: '唇の突き出し',
    shortLabel: '唇突',
    lowLabel: '引く',
    highLabel: '突き出す',
    color: '#ea580c',
    incText: '唇を前に突き出す',
    decText: '唇を引く（横に引く）',
  },
  {
    key: 'larynxHeight',
    label: '喉頭の高さ',
    shortLabel: '喉頭',
    lowLabel: '下げる',
    highLabel: '上げる',
    color: '#16a34a',
    incText: '喉頭を少し上げる',
    decText: '喉頭を下げる',
  },
  {
    key: 'epilarynxNarrow',
    label: '喉頭管の狭め',
    shortLabel: '喉頭管',
    lowLabel: '広げる',
    highLabel: '狭める',
    color: '#db2777',
    incText: '喉頭管を狭める（響きを集める）',
    decText: '喉頭管を広げる',
  },
]);

export const PARAM_KEYS = Object.freeze(PARAM_SPECS.map((s) => s.key));

export function createNeutralParams() {
  return {
    jawOpen: 0,
    tongueFrontBack: 0,
    tongueHeight: 0,
    tongueTipHeight: 0,
    lipOpen: 0,
    lipProtrusion: 0,
    larynxHeight: 0,
    epilarynxNarrow: 0,
  };
}

export function clamp(val, min, max) {
  return val < min ? min : val > max ? max : val;
}

export function sanitizeParams(params = {}) {
  const out = createNeutralParams();
  for (const key of PARAM_KEYS) {
    const v = Number(params[key]);
    out[key] = Number.isFinite(v) ? clamp(v, -1, 1) : 0;
  }
  return out;
}

function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function gaussian(u, center, sigma) {
  const z = (u - center) / sigma;
  return Math.exp(-0.5 * z * z);
}

/**
 * 部位ごとの Heinz & Stevens (1965) 型係数 alpha, beta
 * A = alpha * d^beta (d: cm, A: cm^2)
 */
export function getAreaCoefficients(u) {
  // 喉頭管 (0..0.16, 長さ約 2.5-3.0 cm 相当): alpha=1.4, beta=1.5
  // 咽頭   (0.16..0.52):                      alpha=2.2, beta=1.4
  // 口蓋   (0.52..0.88):                      alpha=2.0, beta=1.5
  // 唇     (0.88..1.00):                      alpha=1.8, beta=1.5
  const tPhx = smoothstep(0.13, 0.19, u);
  const tPal = smoothstep(0.46, 0.58, u);
  const tLip = smoothstep(0.85, 0.92, u);

  let alpha = lerp(1.4, 2.2, tPhx);
  alpha = lerp(alpha, 2.0, tPal);
  alpha = lerp(alpha, 1.8, tLip);

  let beta = lerp(1.5, 1.4, tPhx);
  beta = lerp(beta, 1.5, tPal);
  return { alpha, beta };
}

/**
 * 男声基準の中立時距離 d0 と部位係数（喉頭管は中立断面積 1.0 cm^2、咽頭以遠は 3.0 cm^2）
 */
function getNeutralProfileMale(u) {
  const { alpha, beta } = getAreaCoefficients(u);
  const tPhx = smoothstep(0.13, 0.19, u);
  const neutralAreaBase = lerp(1.0, 3.0, tPhx);
  const d0 = Math.pow(neutralAreaBase / alpha, 1 / beta);
  return { alpha, beta, tPhx, neutralAreaBase, d0 };
}

/**
 * 外側の固定壁（咽頭後壁〜軟口蓋〜硬口蓋〜上唇）上の点と内側法線を返す。
 * 座標系（cm, 男声基準, 左向き顔面）:
 *   +x: 後方（咽頭壁側）, -x: 前方（唇側）
 *   +y: 上方（口蓋側）,   -y: 下方（声門側）
 *
 * 喉頭の高さ（larynxOffsetCm）と唇の突き出し（lipExtCm）を反映して
 * 声門端・唇端の壁長が伸縮する。
 */
function sampleOuterWall(u, larynxOffsetCm, lipExtCm, lengthScale) {
  // 各区間の基準配分（u in [0, 1]）
  // [0.00, 0.40]: 咽頭後壁（垂直上昇）
  // [0.40, 0.64]: 軟口蓋・咽頭湾曲部（半径 R=3.0 cm の90度円弧）
  // [0.64, 0.88]: 硬口蓋〜歯茎（緩やかなアーチ）
  // [0.88, 1.00]: 上唇（水平前方へ延長）
  const R = 3.0 * lengthScale;
  const phxBaseH = 7.2 * lengthScale;
  const phxH = Math.max(3.5 * lengthScale, phxBaseH + larynxOffsetCm);
  const bendTopY = phxBaseH + R; // 湾曲部の天頂高さは頭蓋に固定
  const bendStartY = phxBaseH;
  const glottisY = bendStartY - phxH; // 喉頭を下げると glottisY が負側へ下がる

  const lipBaseLen = 2.0 * lengthScale;
  const lipLen = Math.max(0.8 * lengthScale, lipBaseLen + lipExtCm);

  const palDx = 4.2 * lengthScale;
  const palDrop = 1.35 * lengthScale;

  let x = 0;
  let y = 0;
  let nx = -1;
  let ny = 0;
  let maxDist = 3.0 * lengthScale;

  if (u <= 0.40) {
    const t = u / 0.40;
    x = 0;
    y = glottisY + t * phxH;
    nx = -1;
    ny = 0;
    maxDist = 3.0 * lengthScale;
  } else if (u <= 0.64) {
    const t = (u - 0.40) / 0.24;
    const theta = t * (Math.PI / 2);
    x = -R + R * Math.cos(theta);
    y = bendStartY + R * Math.sin(theta);
    nx = -Math.cos(theta);
    ny = -Math.sin(theta);
    // 湾曲部の曲率中心を超えない上限（交差・反転防止）
    maxDist = 0.88 * R;
  } else if (u <= 0.88) {
    const t = (u - 0.64) / 0.24;
    // C1連続な滑らかアーチ（t=0 で水平、t=1 で再び水平寄りへ）
    const s = t * t * (3 - 2 * t);
    const dsdt = 6 * t * (1 - t);
    x = -R - palDx * t;
    y = bendTopY - palDrop * s;
    const tx = -palDx;
    const ty = -palDrop * dsdt;
    const tLen = Math.hypot(tx, ty) || 1;
    // 左向き接線 (tx<0, ty<=0) に対する下方（内側）法線は (-ty/tLen, tx/tLen)
    nx = -ty / tLen;
    ny = tx / tLen;
    maxDist = 2.9 * lengthScale;
  } else {
    const t = (u - 0.88) / 0.12;
    x = -R - palDx - lipLen * t;
    y = bendTopY - palDrop;
    nx = 0;
    ny = -1;
    maxDist = 3.0 * lengthScale;
  }

  return { x, y, nx, ny, maxDist };
}

/**
 * 固定参照中心線（中立距離 d0 * widthScale のみを使用）の全長を計算する。
 * 舌・顎・唇開き・喉頭管の操作では参照中心線が動かないため、声道長は
 * 喉頭の高さと唇の突き出しだけで変化する。
 */
function computeReferenceCenterlinePoints(voice, larynxOffsetCm, lipExtCm) {
  const pts = new Array(NUM_SECTIONS);
  for (let i = 0; i < NUM_SECTIONS; i++) {
    const u = i / (NUM_SECTIONS - 1);
    const wall = sampleOuterWall(u, larynxOffsetCm, lipExtCm, voice.lengthScale);
    const { d0 } = getNeutralProfileMale(u);
    const refDist = clamp(d0 * voice.widthScale, D_MIN_CM, wall.maxDist);
    pts[i] = {
      x: wall.x + 0.5 * refDist * wall.nx,
      y: wall.y + 0.5 * refDist * wall.ny,
    };
  }
  return pts;
}

function computeNeutralCenterlineRaw(voice) {
  const pts = computeReferenceCenterlinePoints(voice, 0, 0);
  let total = 0;
  for (let i = 0; i < NUM_SECTIONS - 1; i++) {
    total += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  }
  return total;
}

const NEUTRAL_LEN_CORRECTION = {
  male: VOICE_TYPES.male.baseLengthCm / computeNeutralCenterlineRaw(VOICE_TYPES.male),
  female: VOICE_TYPES.female.baseLengthCm / computeNeutralCenterlineRaw(VOICE_TYPES.female),
};

/**
 * パラメータと声種から声道形状・断面積関数を計算する。
 *
 * @param {object} rawParams - 8つの調音パラメータ (-1..+1)
 * @param {'male'|'female'} voiceType - 声種
 * @returns {object} sections, totalLengthCm, lipAreaCm2, hasConstrictionWarning 等
 */
export function computeVocalTract(rawParams = {}, voiceType = 'male') {
  const voice = VOICE_TYPES[voiceType] || VOICE_TYPES.male;
  const p = sanitizeParams(rawParams);

  const lScale = voice.lengthScale;
  const wScale = voice.widthScale;

  // 声道長を変えるのは喉頭の高さと唇の突き出しのみ（男声で最大約 19.4 cm、19.5 cm 以下に収める）
  // 喉頭の高さ: -1 で +1.0 cm 延長（下がる）、+1 で -0.9 cm 短縮（上がる）
  const larynxOffsetCm = (p.larynxHeight < 0 ? -1.0 * p.larynxHeight : -0.9 * p.larynxHeight) * lScale;
  // 唇の突き出し: +1 で +0.9 cm 延長、-1 で -0.5 cm 短縮
  const lipExtCm = (p.lipProtrusion >= 0 ? 0.9 * p.lipProtrusion : 0.5 * p.lipProtrusion) * lScale;

  // 舌体の狭め中心位置 u_c（後: 0.40 上咽頭・軟口蓋奥 〜 中: 0.58 〜 前: 0.76 硬口蓋）
  const uConstr = 0.58 + 0.18 * p.tongueFrontBack;

  const sections = [];
  const refPts = new Array(NUM_SECTIONS);
  let hasConstrictionWarning = false;
  let minDistanceCm = Infinity;
  let minAreaCm2 = Infinity;

  for (let i = 0; i < NUM_SECTIONS; i++) {
    const u = i / (NUM_SECTIONS - 1);
    const wall = sampleOuterWall(u, larynxOffsetCm, lipExtCm, lScale);
    const { alpha, beta, tPhx, d0 } = getNeutralProfileMale(u);

    // 固定参照中心線（声道区間長の計算専用：舌・顎等では動かない）
    const refDist = clamp(d0 * wScale, D_MIN_CM, wall.maxDist);
    refPts[i] = {
      x: wall.x + 0.5 * refDist * wall.nx,
      y: wall.y + 0.5 * refDist * wall.ny,
    };

    // 部位窓関数
    const wSupra = tPhx; // 喉頭管 (u<=0.13) で 0、咽頭以遠 (u>=0.19) で 1
    const wNoLips = 1 - smoothstep(0.86, 0.94, u);
    const gConstr = gaussian(u, uConstr, 0.105) * wSupra * wNoLips;
    const gOral = gaussian(u, 0.66, 0.14) * wSupra * wNoLips;

    // 咽頭窓: 舌体を上げて狭めるときに狭め位置 uConstr と重ならないよう上端を制限
    const wBelowConstr = 1 - smoothstep(uConstr - 0.12, uConstr - 0.02, u);
    const gPhx = gaussian(u, 0.27, 0.075) * wSupra;
    const gPhxComp = gPhx * wBelowConstr;

    const gFront = gaussian(u, 0.78, 0.11) * wNoLips;
    // 舌尖窓にも wNoLips をかけ、唇面積が変わらないようにする
    const gTip = gaussian(u, 0.85, 0.055) * wNoLips;
    const gLip = smoothstep(0.86, 0.94, u);
    const gJaw = smoothstep(0.45, 0.90, u);
    const gEpi = 1 - smoothstep(0.130, 0.152, u);
    // 喉頭管出口直上の下咽頭（u ≈ 0.15〜0.18）のみを局所的に広げる窓
    // 咽頭狭め部（u >= 0.21）へ広がらないよう制限し、F1/F2 の変動を抑える
    const gLphxExp = smoothstep(0.130, 0.152, u) * (1 - smoothstep(0.182, 0.206, u));

    // 1. 舌体の高さ + 前後位置による狭めと体積補償
    //    狭め量を d0 に比例させ、奥舌狭め (tongueFrontBack=-1, tongueHeight=+1) で約 0.30 cm^2 まで絞る
    const dConstr = p.tongueHeight >= 0
      ? -0.81 * d0 * p.tongueHeight * gConstr
      : -0.52 * d0 * p.tongueHeight * gOral;
    const dPhx = 0.42 * p.tongueFrontBack * gPhxComp
      + (p.tongueHeight >= 0 ? 0.50 * p.tongueHeight * gPhxComp : 0.50 * p.tongueHeight * gPhx);
    const dFront = (p.tongueFrontBack < 0 ? -0.55 * p.tongueFrontBack : -0.05 * p.tongueFrontBack) * gFront;

    // 2. 顎の開き（口腔前方〜唇を開く＋大きく開くと咽頭がわずかに狭まる）
    const dJaw = 0.75 * p.jawOpen * gJaw - 0.18 * Math.max(0, p.jawOpen) * gPhx;

    // 3. 舌尖の高さ（歯茎部 u=0.85 の狭め）
    const dTip = -0.85 * p.tongueTipHeight * gTip;

    // 4. 唇の開き（唇部 u=0.88..1.0 の開口）
    const dLip = (p.lipOpen >= 0 ? 0.95 * p.lipOpen : 1.15 * p.lipOpen) * gLip;

    // 5. 喉頭管の狭め（Sundberg 1974 歌唱フォルマント用）
    //    中立約 1.0 cm^2 から約 0.40 cm^2 へ狭め、出口直上 (u≈0.15〜0.18) の下咽頭のみを
    //    局所拡張して下端の音響アドミタンスを補償し、F1/F2 変動を ±5% 以内に抑制する
    const dEpi = (p.epilarynxNarrow >= 0
      ? -0.46 * d0 * p.epilarynxNarrow
      : -0.55 * d0 * p.epilarynxNarrow) * gEpi;
    const dLphxExp = (p.epilarynxNarrow > 0 ? 0.68 * p.epilarynxNarrow : 0) * gLphxExp;

    // 合計距離（男声 cm → 声種スケール）
    const dRaw = (d0 + dConstr + dPhx + dFront + dJaw + dTip + dLip + dEpi + dLphxExp) * wScale;

    // 交差・反転防止のため必ず [D_MIN_CM, wall.maxDist] にクランプ
    const isClampedLow = dRaw <= D_MIN_CM;
    const distanceCm = clamp(dRaw, D_MIN_CM, wall.maxDist);
    const isNearClosure = distanceCm <= NEAR_CLOSURE_CM;
    if (isNearClosure || isClampedLow) {
      hasConstrictionWarning = true;
    }

    // Heinz & Stevens 型断面積（下限 A_MIN_CM2 を保証）
    const areaCm2 = Math.max(A_MIN_CM2, alpha * Math.pow(distanceCm, beta));

    if (distanceCm < minDistanceCm) minDistanceCm = distanceCm;
    if (areaCm2 < minAreaCm2) minAreaCm2 = areaCm2;

    const innerX = wall.x + distanceCm * wall.nx;
    const innerY = wall.y + distanceCm * wall.ny;
    const centerX = wall.x + 0.5 * distanceCm * wall.nx;
    const centerY = wall.y + 0.5 * distanceCm * wall.ny;

    sections.push({
      index: i,
      u,
      outerX: wall.x,
      outerY: wall.y,
      innerX,
      innerY,
      centerX,
      centerY,
      nx: wall.nx,
      ny: wall.ny,
      distanceCm,
      rawDistanceCm: dRaw,
      areaCm2,
      lengthCm: 0, // 後段で固定参照中心線から計算
      alpha,
      beta,
      isClampedLow,
      isNearClosure,
    });
  }

  // 固定参照中心線に沿った区間長 l_i（中立で厳密に基準声道長、舌・顎操作で不変）
  const corr = NEUTRAL_LEN_CORRECTION[voice.id] || 1.0;
  const segDist = new Array(NUM_SECTIONS - 1);
  for (let i = 0; i < NUM_SECTIONS - 1; i++) {
    const dx = refPts[i + 1].x - refPts[i].x;
    const dy = refPts[i + 1].y - refPts[i].y;
    segDist[i] = Math.max(0.05, Math.hypot(dx, dy) * corr);
  }

  let totalLengthCm = 0;
  for (let i = 0; i < NUM_SECTIONS; i++) {
    let len;
    if (i === 0) {
      len = 0.5 * segDist[0];
    } else if (i === NUM_SECTIONS - 1) {
      len = 0.5 * segDist[NUM_SECTIONS - 2];
    } else {
      len = 0.5 * (segDist[i - 1] + segDist[i]);
    }
    sections[i].lengthCm = len;
    totalLengthCm += len;
  }

  const lipSection = sections[NUM_SECTIONS - 1];
  const lipRadiusCm = Math.sqrt(lipSection.areaCm2 / Math.PI);

  return {
    voiceType: voice.id,
    params: p,
    sections,
    totalLengthCm,
    lipAreaCm2: lipSection.areaCm2,
    lipRadiusCm,
    minDistanceCm,
    minAreaCm2,
    hasConstrictionWarning,
  };
}
