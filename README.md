# GLOBETROT — ここは地球のどこ？

衛星写真や街路画像を見て、それが地球のどこかを当てる位置当てゲーム。ビルド不要の静的サイトです。

## 遊び方
- `index.html` を任意の静的サーバで配信（ES Modules を使うので `file://` では動きません）
  - 例: `python3 -m http.server 8000` → http://localhost:8000/
  - Netlify ではサイトのトップページで公開されます

## 機能
- **マップ 10種**: 世界 / 日本 / ヨーロッパ / アジア / 北米 / 南米 / アフリカ / オセアニア / アメリカ合衆国 / 世界の大都市
- **モード**: クラシック（5ラウンド・最大25,000点）、国当てストリーク（国をクリックして連続正解に挑戦）
- **ビュー**: 衛星写真（Esri World Imagery・キー不要）、Google ストリートビュー（Google Maps APIキー）、Mapillary（無料トークン）
- Google APIキーを設定すると回答用の地図も Google マップに。キーがなければ OpenStreetMap（失敗時は Esri に自動切替）
- Google の使用量（ストリートビュー枚数・地図読み込み回数）を端末ごとに月単位で記録し、設定した月間上限（初期値 4,500 枚）に達するとストリートビューを使わない
- ホーム画面に追加できる PWA（オフライン起動対応）
- **難易度**（初期ズーム・移動範囲）と **ルール**（移動あり / 移動なし / NMPZ）、**制限時間**
- 正解との大圏距離から指数関数で採点（マップの広さに合わせてスケール）
- 回答後に推測地点→正解の大圏ルートをアニメーション表示、国の正誤判定
- **チャレンジURL**: 同じシードで友達と同じ5か所に挑戦
- 自己ベスト・プレイ履歴（localStorage）、効果音（WebAudio 合成）、スマホ対応、回転する地球儀のタイトル画面
- ショートカット: `Space` 回答/次へ、`R` スタート地点へ、`+`/`-` ズーム

## データ
`data/` は `tools/build-data.cjs` で生成しています。

- 都市: [all-the-cities](https://www.npmjs.com/package/all-the-cities)（GeoNames, CC BY 4.0）から国ごとに最大300件（日本・米国は多め）を抽出
- 国境: [world-atlas](https://www.npmjs.com/package/world-atlas) 50m（Natural Earth, Public Domain）
- 国名（日本語）: i18n-iso-countries、大陸: countries-list

再生成:
```sh
npm i all-the-cities i18n-iso-countries countries-list world-atlas
node tools/build-data.cjs data
```

## ライブラリ（vendor/）
Leaflet 1.9.4、d3-geo / d3-array、topojson-client、MapillaryJS 4.1.2（ストリートモード時のみ読み込み）

## 地図・画像
- 衛星写真: Esri World Imagery
- 回答用地図: © OpenStreetMap contributors / Esri / Google マップ
- 街路画像: Mapillary
