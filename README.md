# korabo-scripts

株式会社こらぼの Tampermonkey / GAS スクリプト置き場。
GASのURL・合言葉・フォルダIDはコードに書かず、ブラウザ側やスクリプト プロパティに保存する。

## 求人原稿PDF保存
- `tampermonkey/job-posting-pdf.user.js`（Tampermonkey）
  - Indeed・求人ボックス・Airwork の原稿画面に「PDFでDrive保存」ボタンを出す
  - 求人ボックスは「PC版プレビュー」をそのままPDFにする（写真入り）
  - インストール：Tampermonkeyで下のURLを開く（以後は自動更新）
    https://raw.githubusercontent.com/sakaisho1rodesu-sys/korabo-scripts/main/tampermonkey/job-posting-pdf.user.js
- `gas/job-posting-pdf.gs`（GAS・控え）
  - Airwork レポートの GAS プロジェクトに「求人原稿PDF保存.gs」として同居させている
  - GASは自動では入れ替わらないので、更新時はエディタに貼ってデプロイを「新バージョン」で更新する
