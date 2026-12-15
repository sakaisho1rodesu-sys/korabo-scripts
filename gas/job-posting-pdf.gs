/**
 * 求人原稿PDF保存（GAS）— Airwork レポートと同じプロジェクトに置くファイル
 * Ver2.4  2026-12-15  保存のたびに、同じ求人の古いPDFは最新と1つ前の2本だけ残し、それより前をゴミ箱へ移す
 * Ver2.3  2026-12-14  「※選択式のタグです」の注記を外す。見出し直下のタグ（職場環境など）は項目名なしで見出しのすぐ下に並べる
 * Ver2.2  2026-12-11  「ポイント」など選択式のタグを、文章ではなく枠つきのタグで表示する（Airwork）
 * Ver2.1  2026-12-10  PDFの末尾に出ていた「株式会社こらぼ」の表記を外した（Airwork・求人ボックスとも）
 * Ver2.0  2026-12-05  掲載ページと同じく「応募画面へ進む」「お気に入り」ボタンを冒頭と末尾に表示（見た目のみ）
 * Ver1.9  2026-12-05  勤務地に地図（Google マップの静止画像＋リンク）を入れる。職場の雰囲気を会社情報・選考の前へ
 * Ver1.8  2026-12-05  職場の雰囲気の目盛りを●○の文字で表示（PDF変換で塗りが消えるため）
 * Ver1.7  2026-12-05  求人ボックスの「職場の雰囲気・仕事のスタイル・活かせる持ち味」を目盛り付きで載せる
 * Ver1.6  2026-12-04  写真は元の大きさ以上に引き伸ばさない（Airworkの粗さ対策）。冒頭に給与・勤務地・雇用形態の要約を出す
 * Ver1.5  2026-12-04  Airworkも掲載ページ風レイアウトに対応（見出しの中に「項目名｜内容」の表）
 * Ver1.4  2026-12-04  求人ボックスは掲載ページに近いレイアウト（写真・特徴タグ・各項目）で、文字が選べるPDFを作る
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
    if (p.kbx) {
      pdf = Utilities.newBlob(buildKbxHtml_(p.kbx, media, company, job, ver), 'text/html', 'tmp.html').getAs('application/pdf').setName(fileName);
    } else if (p.pdfBase64) {
      pdf = Utilities.newBlob(Utilities.base64Decode(p.pdfBase64), 'application/pdf', fileName);
    } else {
      const html = buildHtml_(p, media, company, job, ver);
      pdf = Utilities.newBlob(html, 'text/html', 'tmp.html').getAs('application/pdf').setName(fileName);
    }
    const file = jobFolder.createFile(pdf);
    trimOld_(jobFolder, `${media}_${job}_`, 2);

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
// 同じ求人のPDFを版数の新しい順に並べ、keep 本より前をゴミ箱へ（30日間は戻せる）
function trimOld_(folder, prefix, keep) {
  try {
    const list = [];
    const it = folder.getFilesByType(MimeType.PDF);
    while (it.hasNext()) {
      const f = it.next(), n = f.getName(), m = n.match(/ver(\d+)/);
      if (n.indexOf(prefix) === 0 && m) list.push({ f, v: Number(m[1]) });
    }
    list.sort((a, b) => b.v - a.v).slice(keep).forEach(x => x.f.setTrashed(true));
  } catch (e) { console.warn('古いPDFの整理に失敗', e); }
}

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
  </body></html>`;
}

/** 求人ボックス：掲載ページに寄せたレイアウト（写真・特徴タグ・各項目） */
function buildKbxHtml_(k, media, company, job, ver) {
  const date = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy年M月d日');
  const br = s => esc_(s).replace(/\n/g, '<br>');
  // 写真：{u,w,h} か data URL 文字列。小さい写真は引き伸ばさない
  const photos = (k.photos || []).map(p => typeof p === 'string' ? { u: p, w: 900 } : p)
    .filter(p => p && /^data:image\/(jpeg|png);base64,/.test(p.u));
  const img = (p, maxPx) => `<img src="${p.u}" style="width:100%;max-width:${Math.min(p.w || maxPx, maxPx)}px;border-radius:4px">`;
  let grid = '';
  if (photos.length) {
    const big = photos[0].w >= 700;
    const first = big ? `<div style="margin:10px 0;text-align:center">${img(photos[0], 700)}</div>` : '';
    const rest = big ? photos.slice(1) : photos;
    let cells = '';
    for (let i = 0; i < rest.length; i += 3) {
      cells += '<tr>' + [0, 1, 2].map(j => `<td style="width:33%;padding:3px;text-align:center;vertical-align:top">${rest[i + j] ? img(rest[i + j], 230) : ''}</td>`).join('') + '</tr>';
    }
    grid = first + (cells ? `<table style="width:100%;border-collapse:collapse;margin-top:6px">${cells}</table>` : '');
  }
  // 冒頭の要約（給与・勤務地・雇用形態）
  const pickLine = names => {
    for (const s of (k.sections || [])) {
      if (s.items) { const it = s.items.find(x => names.indexOf(x.label) !== -1); if (it) return it.body.split('\n').filter(Boolean)[0]; }
      else if (names.indexOf(s.title) !== -1) return String(s.body || '').split('\n').filter(Boolean)[0];
    }
    return '';
  };
  const sum = [['給与', pickLine(['給与・報酬', '給与'])], ['勤務地', pickLine(['勤務地・交通', '住所'])],
    ['アクセス', pickLine(['アクセス'])], ['雇用形態', pickLine(['雇用形態'])]].filter(x => x[1]);
  const summary = sum.length ? `<table style="width:100%;border-collapse:collapse;margin:8px 0;font-size:10pt">` +
    sum.map(x => `<tr><th style="width:16%;text-align:left;padding:4px 6px;background:#f4f7f6;border:1px solid #dde5e1">${x[0]}</th><td style="padding:4px 6px;border:1px solid #dde5e1;font-weight:bold">${esc_(x[1])}</td></tr>`).join('') + '</table>' : '';
  const tags = (k.tags || []).map(t => `<span style="display:inline-block;border:1px solid #bbb;border-radius:10px;padding:1px 8px;margin:2px 3px 2px 0;font-size:8.5pt;color:#444">${esc_(t)}</span>`).join('');
  // 勤務地の地図（GAS の Maps サービスで静止画像を作る。APIキー不要）
  const mapHtml = addr => {
    if (!addr) return '';
    let img = '';
    try {
      const b = Maps.newStaticMap().setSize(640, 300).setLanguage('ja').setZoom(15).addMarker(addr).getBlob();
      img = `<img src="data:image/png;base64,${Utilities.base64Encode(b.getBytes())}" style="width:100%;max-width:640px;margin-top:8px;border:1px solid #ddd">`;
    } catch (e) { img = ''; }
    const url = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(addr);
    return `${img}<div style="font-size:9pt;margin-top:4px"><a href="${url}" style="color:#2b5d4f">Googleマップで見る：${esc_(addr)}</a></div>`;
  };
  const isPlace = s => s.title === '勤務地・交通' || s.title === '勤務地';
  const addrOf = s => s.items
    ? ((s.items.find(it => it.label === '住所') || {}).body || '').replace(/〒?\s*\d{3}-?\d{4}\s*/, '').split('\n').filter(Boolean).join('')
    : String(s.body || '').split('\n').filter(Boolean)[0] || '';
  // 「ポイント」など、選択式のタグは、文章ではなくタグの形（枠つき）で見せる
  const chips = arr => arr.map(t => `<span style="display:inline-block;border:1px solid #2b5d4f;background:#e8f2ee;color:#1f4a3d;border-radius:10px;padding:1px 9px;margin:2px 4px 2px 0;font-size:9pt">${esc_(t)}</span>`).join('');
  const secList = (k.sections || []).map(s => {
    const inner = s.items
      ? `<table style="width:100%;border-collapse:collapse;font-size:10pt">` + s.items.map(it => (!it.label && it.tags && it.tags.length)
          ? `<tr><td colspan="2" style="padding:4px 0 8px;border:none">${chips(it.tags)}</td></tr>` :
          `<tr><th style="width:22%;background:#eef3f1;text-align:left;vertical-align:top;padding:6px;border:1px solid #d5ddd9;font-weight:bold">${esc_(it.label)}</th>` +
          `<td style="padding:6px;border:1px solid #d5ddd9;vertical-align:top;line-height:1.7">${it.tags && it.tags.length ? chips(it.tags) : br(it.body)}</td></tr>`).join('') + `</table>`
      : `<div style="font-size:10pt;line-height:1.7">${br(s.body || '')}</div>`;
    return `
    <div style="margin-top:14px">
      ${s.title ? `<div style="font-size:12pt;font-weight:bold;color:#2b5d4f;border-left:4px solid #2b5d4f;padding-left:8px;margin-bottom:6px">${esc_(s.title)}</div>` : ''}
      ${inner}
      ${isPlace(s) ? mapHtml(addrOf(s)) : ''}
    </div>`;
  });
  // 職場の雰囲気など（左の言葉・目盛り・右の言葉）
  const mood = (k.mood || []).length ? `
    <div style="margin-top:14px">
      <div style="font-size:12pt;font-weight:bold;color:#2b5d4f;border-left:4px solid #2b5d4f;padding-left:8px;margin-bottom:6px">職場について</div>
      ${k.mood.map(m => `<div style="font-weight:bold;font-size:10pt;margin:8px 0 4px">${esc_(m.group)}</div>
      <table style="width:100%;border-collapse:collapse;font-size:10pt">${m.rows.map(r => `<tr>
        <td style="width:34%;text-align:right;padding:3px 8px;border-bottom:1px solid #e5ebe8">${esc_(r.l)}</td>
        <td style="width:32%;text-align:center;padding:3px 0;border-bottom:1px solid #e5ebe8;font-size:13pt;letter-spacing:4px;white-space:nowrap">${Array.from({ length: r.n }, (_, i) =>
          i + 1 === r.pos ? '<b style="color:#2b5d4f">●</b>' : '<span style="color:#b8c4bf">○</span>').join('')}</td>
        <td style="width:34%;text-align:left;padding:3px 8px;border-bottom:1px solid #e5ebe8">${esc_(r.r)}</td></tr>`).join('')}</table>`).join('')}
    </div>` : '';
  // 掲載ページと同じボタン（PDF上では見た目だけ。塗りが消えないよう bgcolor 属性も付ける）
  const btns = `<table style="width:100%;border-collapse:separate;border-spacing:6px 0;margin:12px 0"><tr>
    <td bgcolor="#ff6a00" style="width:68%;background:#ff6a00;color:#ffffff;text-align:center;font-weight:bold;font-size:12pt;padding:10px;border-radius:6px;border:2px solid #ff6a00">応募画面へ進む</td>
    <td style="width:32%;text-align:center;font-weight:bold;font-size:11pt;padding:10px;border:2px solid #ff6a00;color:#ff6a00;border-radius:6px">☆ お気に入り</td>
  </tr></table>`;
  // 職場の雰囲気は、会社情報・選考の前に入れる（掲載ページと同じ順）
  const titles = (k.sections || []).map(s => s.title || '');
  let at = titles.findIndex(t => /企業情報|会社情報|選考|応募/.test(t));
  if (at < 0) at = secList.length;
  const secs = secList.slice(0, at).join('') + mood + secList.slice(at).join('');
  return `<html><head><meta charset="utf-8"></head><body style="font-family:sans-serif;color:#222;margin:0">
    <div style="border-bottom:2px solid #2b5d4f;padding-bottom:6px;margin-bottom:10px">
      <div style="font-size:13pt;font-weight:bold">${esc_(company)} 御中</div>
      <div style="color:#555;font-size:9pt">${esc_(media)} 求人原稿　${ver === 1 ? 'ver1' : '修正ver' + ver}　${date}</div>
    </div>
    <div style="font-size:9.5pt;color:#555">${esc_(k.company || '')}</div>
    <div style="font-size:15pt;font-weight:bold;line-height:1.4;margin:4px 0 8px">${esc_(k.title || job)}</div>
    <div>${tags}</div>
    ${summary}
    ${btns}
    ${grid}
    ${secs}
    ${btns}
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
