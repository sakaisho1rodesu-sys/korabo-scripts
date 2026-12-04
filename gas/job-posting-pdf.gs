/**
 * 求人原稿PDF保存（GAS）— Airwork レポートと同じプロジェクトに置くファイル
 * Ver1.3  2026-12-04  ブラウザで作ったPDF（pdfBase64）が届いたときは、そのまま保存する（求人ボックスの掲載プレビュー）
 * Ver1.2  2026-12-04  Driveの書き込み許可を取り直す authDrive を追加
 * Ver1.1  2026-12-04  AirworkのGASプロジェクトに同居（受け口は Airwork 側の doPost から savePdf_ を呼ぶ）
 * Ver1.0  2026-12-04  新規作成（Indeed・求人ボックス）
 *
 * Tampermonkey から原稿の項目を受け取り、PDFにしてDriveへ保存する。
 * 保存先：ROOT / {社名}御中 / {媒体}_{職種}_{社名}御中 / {媒体}_{職種}_修正verN_{社名}御中.pdf
 *   ・1本目は「ver1」、2本目以降は「修正ver2」「修正ver3」…と自動で上がる
 *   ・ROOT の中に社名を含むフォルダがあればそれを使い、なければ作る
 *
 * スクリプトプロパティ（プロジェクトの設定 → スクリプト プロパティ）
 *   ROOT_FOLDER_ID … 保存先の親フォルダID（必須）
 *   SHARE_LINK     … true にすると職種フォルダを「リンクを知っている人は閲覧可」にする（任意）
 *   TOKEN          … Tampermonkey 側と同じ合言葉（任意。設定すると一致しない送信を拒否）
 */

const MEDIA_LABEL = { indeed: 'indeed', kyujinbox: '求人ボックス', en: 'エン転職', mynavi: 'マイナビ', doda: 'doda' };

function savePdf_(p) {
  try {
    const props = PropertiesService.getScriptProperties();
    const token = props.getProperty('TOKEN');
    if (token && p.token !== token) return json_({ ok: false, error: '合言葉が一致しません' });

    const rootId = props.getProperty('ROOT_FOLDER_ID');
    if (!rootId) return json_({ ok: false, error: 'ROOT_FOLDER_ID が未設定です' });

    const media = MEDIA_LABEL[p.media] || p.media || '媒体';
    const company = clean_(p.company) || '社名未設定';
    const job = clean_(p.jobTitle) || '職種未設定';

    const root = DriveApp.getFolderById(rootId);
    const companyFolder = findOrCreate_(root, company, company + '御中');
    const jobFolderName = `${media}_${job}_${company}御中`;
    const jobFolder = findOrCreate_(companyFolder, jobFolderName, jobFolderName, true);

    const ver = nextVer_(jobFolder, `${media}_${job}_`);
    const fileName = `${media}_${job}_${ver === 1 ? 'ver1' : '修正ver' + ver}_${company}御中.pdf`;

    let pdf;
    if (p.pdfBase64) {
      pdf = Utilities.newBlob(Utilities.base64Decode(p.pdfBase64), 'application/pdf', fileName);
    } else {
      const html = buildHtml_(p, media, company, job, ver);
      pdf = Utilities.newBlob(html, 'text/html', 'tmp.html').getAs('application/pdf').setName(fileName);
    }
    const file = jobFolder.createFile(pdf);

    if (props.getProperty('SHARE_LINK') === 'true') {
      jobFolder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    }
    return json_({ ok: true, folderUrl: jobFolder.getUrl(), fileUrl: file.getUrl(), fileName: fileName, ver: ver });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

/** 名前に key を含むフォルダを探す（exact=true なら完全一致）。なければ newName で作る */
function findOrCreate_(parent, key, newName, exact) {
  const it = parent.getFolders();
  while (it.hasNext()) {
    const f = it.next();
    const n = f.getName();
    if (exact ? n === key : n.indexOf(key) !== -1) return f;
  }
  return parent.createFolder(newName);
}

/** 同じ職種のPDFを数えて次の版数を返す */
function nextVer_(folder, prefix) {
  let max = 0;
  const it = folder.getFiles();
  while (it.hasNext()) {
    const n = it.next().getName();
    if (n.indexOf(prefix) !== 0) continue;
    const m = n.match(/ver(\d+)/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

function buildHtml_(p, media, company, job, ver) {
  const rows = (p.fields || [])
    .filter(f => f && f.value && String(f.value).trim())
    .map(f => `<tr><th>${esc_(f.label || '')}</th><td>${esc_(f.value).replace(/\n/g, '<br>')}</td></tr>`)
    .join('');
  const date = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy年M月d日');
  return `<html><head><meta charset="utf-8"><style>
    body{font-family:sans-serif;font-size:10.5pt;color:#222;margin:0}
    .head{border-bottom:2px solid #2b5d4f;padding-bottom:6px;margin-bottom:12px}
    .to{font-size:13pt;font-weight:bold}
    .meta{color:#555;font-size:9pt}
    h1{font-size:15pt;margin:8px 0 4px}
    table{width:100%;border-collapse:collapse}
    th{width:24%;background:#eef3f1;text-align:left;vertical-align:top;padding:6px;border:1px solid #ccd}
    td{padding:6px;border:1px solid #ccd;vertical-align:top}
    .foot{margin-top:14px;color:#777;font-size:8.5pt}
  </style></head><body>
    <div class="head">
      <div class="to">${esc_(company)} 御中</div>
      <div class="meta">${esc_(media)} 求人原稿　${ver === 1 ? 'ver1' : '修正ver' + ver}　${date}</div>
      <h1>${esc_(job)}</h1>
    </div>
    <table>${rows}</table>
    <div class="foot">株式会社こらぼ</div>
  </body></html>`;
}

function clean_(s) { return String(s || '').replace(/[\\/:*?"<>|\n\r\t]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40); }
function esc_(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/** 動作確認用：エディタでこの関数を実行するとテスト用PDFが1つ保存される */
function testSave() {
  const res = savePdf_({
    token: PropertiesService.getScriptProperties().getProperty('TOKEN') || '',
    media: 'indeed', company: 'テスト株式会社', jobTitle: '施工管理',
    fields: [{ label: '職種', value: '施工管理' }, { label: '給与', value: '月給30万円〜' }, { label: '仕事内容', value: 'テスト\n2行目' }]
  });
  Logger.log(res.getContent());
}

/** 初回だけ実行：Driveの作成・編集の許可を取る（「権限テスト」フォルダを作ってすぐゴミ箱へ入れる） */
function authDrive() {
  const f = DriveApp.getRootFolder().createFolder('権限テスト');
  f.setTrashed(true);
  Logger.log('Driveの許可OK');
}
