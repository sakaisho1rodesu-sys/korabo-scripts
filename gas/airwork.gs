/**
 * Airwork レポート自動化 — GAS Ver13（Tampermonkey 4.7 対応）
 * Ver13：求人ボックスのレポート（求人ボックスレポート.gs）の受け口を追加
 * Ver12：求人原稿PDF保存（別ファイル 求人原稿PDF保存.gs）の受け口を同居させた
 *
 * 1つのスプレッドシートに「社名タブ」を並べる。
 *   社名タブ … 広告（有料配信）ごとに「見出し → 日別 → 合計」のかたまりを、掲載開始の新しい順に並べる。
 *              応募数は日別の列の横にある。応募があった日は行が緑になる。
 *   _データ  … 保存した日別データの元（社名×広告×配信日で1行）。非表示。手で触らない。
 *   _応募者  … Airwork の応募者一覧から取り込んだ応募（応募日時・氏名・年齢・性別・対応状況）。氏名は表には出さず、応募数セルのメモ（ノート）にだけ入れる。非表示。
 *              応募者一覧があるときは、応募数・応募日を実際の応募日時で集計する。
 * 手で入力してよいのは、社名タブの「メモ」列だけ。再保存しても消えない。
 *
 * 社名を増やすとき：COMPANIES に社名を足し、Tampermonkey の CLIENT_MAPPING にも同じ社名を足す。
 */

// 保存先のスプレッドシートのID。ここに入れたシートへ必ず保存する（setup を実行すると反映される）。
// 空にすると、このスクリプトを入れたシート（拡張機能 → Apps Script）か、前回の保存先を使う。
var MASTER_SHEET_ID = '1R6E4XWG0LuBo0SN2DIimW9ERssIuVnWai5-KpBCHrPc';

var COMPANIES = ['煌信設備'];

var MASTER_TITLE = 'Airwork広告運用レポート（社内用）';
var DATA_SHEET = '_データ';
var DATA_HEADERS = ['社名', '広告番号', '職種名', '開始日', '終了日', '状態', '配信日', '表示回数', 'クリック数', '応募開始数', '応募数', '利用済予算', '取得日'];
var ENTRY_SHEET = '_応募者';
var ENTRY_HEADERS = ['社名', '応募ID', '応募日時', '年齢・性別', '雇用形態', '求人名', '求人番号', '対応状況', '取得日', '氏名'];
var HEAD = ['掲載日', '表示回数', 'クリック数', 'クリック率', '応募数', '応募率', '利用済予算', 'クリック単価', '応募単価', 'メモ'];
var NCOL = 10;      // 見える列 A〜J
var KEY_COL = 11;   // K：広告番号|日付（非表示。メモを再保存後も同じ行へ戻すための目印）
var NAVY = '#1f3a5f';

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return out_({ status: 'ok', version: 'v12', clients: COMPANIES });
}

/* ---------- 共通 ---------- */

function num_(s) {
  var t = String(s == null ? '' : s).replace(/[,¥\s]/g, '');
  if (/%$/.test(t)) return (parseFloat(t) || 0) / 100;
  var n = parseFloat(t);
  return isNaN(n) ? 0 : n;
}

function ymd_(s) {
  var m = String(s || '').match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function pad2_(n) { return ('0' + n).slice(-2); }

// どんな形で入っていても 'yyyy/MM/dd' の文字にそろえる
function dstr_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy/MM/dd');
  var a = ymd_(v);
  return a ? a[0] + '/' + pad2_(a[1]) + '/' + pad2_(a[2]) : '';
}

function todayJst_() { return Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd'); }
function nowJst_() { return Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'); }

// 「[広告番号：2017454] 正社員_設備の施工スタッフ_260224124848」→「正社員_設備の施工スタッフ」
function jobTitle_(n) {
  return String(n).replace(/^\s*\[広告番号[：:]\s*\d+\]\s*/, '').replace(/_\d{12}\s*$/, '').trim();
}

function styleHeader_(rg) {
  rg.setFontWeight('bold').setFontColor('#ffffff').setBackground(NAVY)
    .setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true);
}

function masterSs_() {
  if (MASTER_SHEET_ID) return SpreadsheetApp.openById(MASTER_SHEET_ID);
  var id = PropertiesService.getScriptProperties().getProperty('MASTER_ID');
  if (!id) throw new Error('保存先のスプレッドシートがまだありません。Apps Script のエディタで setup を1回実行してください');
  return SpreadsheetApp.openById(id);
}

/* ---------- _データ（保存した日別データの元） ---------- */

function ensureData_(ss) {
  var sh = ss.getSheetByName(DATA_SHEET);
  if (!sh) sh = ss.insertSheet(DATA_SHEET);
  var h = sh.getRange(1, 1, 1, DATA_HEADERS.length);
  h.setValues([DATA_HEADERS]);
  styleHeader_(h);
  sh.setFrozenRows(1);
  try { sh.hideSheet(); } catch (e) {}
  return sh;
}

// 広告1つ分の日別データを入れ替える（社名＋広告番号が同じ行は消して、新しく入れ直す）
function storeAd_(ss, p, adNo) {
  var incoming = p.daily_rows || [];
  var company = p.company_name;
  var title = jobTitle_(p.campaign_name);
  var sd = dstr_(p.start_date), ed = dstr_(p.end_date);
  var today = todayJst_();

  var add = [];
  incoming.forEach(function (r) {
    var d = dstr_(r[0]);
    if (!d) return;
    add.push([company, Number(adNo), title, sd, ed, p.status || '', d,
      num_(r[1]), num_(r[3]), num_(r[5]), num_(r[7]), num_(r[12]), today]);
  });
  if (!add.length) return { action: '', count: 0 };

  var sh = ensureData_(ss);
  var last = sh.getLastRow();
  var keep = [], had = false;
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, DATA_HEADERS.length).getValues().forEach(function (r) {
      if (String(r[0]) === company && String(r[1]) === String(adNo)) { had = true; return; }
      keep.push(r);
    });
    sh.getRange(2, 1, last - 1, DATA_HEADERS.length).clear();
  }
  var all = keep.concat(add);
  [4, 5, 6, 7, 13].forEach(function (c) { sh.getRange(2, c, all.length, 1).setNumberFormat('@'); });
  sh.getRange(2, 1, all.length, DATA_HEADERS.length).setValues(all);
  return { action: had ? '更新' : '追加', count: add.length };
}

/* ---------- _応募者（応募者一覧から取り込んだ応募） ---------- */

function ensureEntries_(ss) {
  var sh = ss.getSheetByName(ENTRY_SHEET);
  if (!sh) sh = ss.insertSheet(ENTRY_SHEET);
  var h = sh.getRange(1, 1, 1, ENTRY_HEADERS.length);
  h.setValues([ENTRY_HEADERS]);
  styleHeader_(h);
  sh.setFrozenRows(1);
  try { sh.hideSheet(); } catch (e) {}
  return sh;
}

// 応募ID（Airwork 側の番号）をキーに、追加・更新する。氏名は _応募者 の最後の列に入れる（表には出さない）
function storeEntries_(ss, company, entries) {
  var sh = ensureEntries_(ss);
  var last = sh.getLastRow();
  var rows = [], index = {};
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, ENTRY_HEADERS.length).getValues().forEach(function (r) {
      while (r.length < ENTRY_HEADERS.length) r.push('');
      rows.push(r);
      index[String(r[0]) + '|' + String(r[1])] = rows.length - 1;
    });
  }
  var today = todayJst_(), added = 0, n = 0;
  (entries || []).forEach(function (e) {
    var at = String(e.at || '');
    if (!e.id || !/\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2}/.test(at)) return;
    var jm = String(e.job || '').match(/^\[(\d+)\]\s*(.*)$/);
    var key = company + '|' + String(e.id);
    var old = index[key] !== undefined ? rows[index[key]] : null;
    var nm = String(e.name || '') || (old && old[9] ? String(old[9]) : '');
    var row = [company, String(e.id), at, String(e.age_sex || ''), String(e.emp || ''),
      jm ? jm[2] : String(e.job || ''), jm ? jm[1] : '', String(e.status || ''), today, nm];
    if (index[key] === undefined) { rows.push(row); index[key] = rows.length - 1; added++; }
    else { rows[index[key]] = row; }
    n++;
  });
  if (!rows.length) return { count: 0, added: 0 };
  if (last >= 2) sh.getRange(2, 1, last - 1, ENTRY_HEADERS.length).clear();
  [2, 3, 7].forEach(function (c) { sh.getRange(2, c, rows.length, 1).setNumberFormat('@'); });
  sh.getRange(2, 1, rows.length, ENTRY_HEADERS.length).setValues(rows);
  return { count: n, added: added };
}

function readEntries_(ss, company) {
  var sh = ss.getSheetByName(ENTRY_SHEET);
  if (!sh) return [];
  var last = sh.getLastRow();
  if (last < 2) return [];
  var out = [];
  sh.getRange(2, 1, last - 1, ENTRY_HEADERS.length).getValues().forEach(function (r) {
    if (String(r[0]) !== company) return;
    var m = String(r[2]).match(/(\d{4})\/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/);
    if (!m) return;
    out.push({
      id: String(r[1]), date: m[1] + '/' + pad2_(m[2]) + '/' + pad2_(m[3]), time: pad2_(m[4]) + ':' + m[5],
      ageSex: String(r[3]), emp: String(r[4]), job: String(r[5]), status: String(r[7]), name: String(r[9] || '')
    });
  });
  out.sort(function (a, b) {
    var x = a.date + a.time, y = b.date + b.time;
    return x < y ? -1 : x > y ? 1 : 0;
  });
  return out;
}

// 広告名に、求人名と雇用形態が含まれる応募だけを、その広告のものとする
function entryFits_(title, e) {
  return (!e.job || String(title).indexOf(e.job) !== -1) && (!e.emp || String(title).indexOf(e.emp) !== -1);
}

// 「9/4 06:45（44歳／男性・面接調整開始）」
function entryLabel_(e) {
  var m = ymd_(e.date);
  var inner = [e.ageSex, e.status].filter(function (x) { return x; }).join('・');
  return m[1] + '/' + m[2] + ' ' + e.time + (inner ? '（' + inner + '）' : '');
}

// メモ用：「06:45　山田 太郎（44歳／男性）正社員・面接調整開始」
function entryNote_(e) {
  var head = e.time + '　' + (e.name || '氏名不明') + (e.ageSex ? '（' + e.ageSex + '）' : '');
  return head + (e.emp || e.status ? '　' + [e.emp, e.status].filter(function (x) { return x; }).join('・') : '');
}

/* ---------- 社名タブ ---------- */

function companySheet_(ss, company) {
  var sh = ss.getSheetByName(company);
  if (!sh) sh = ss.insertSheet(company, Math.max(COMPANIES.indexOf(company), 0));
  return sh;
}

// 手入力のメモを、広告番号|日付 をキーにして読んでおく
function readMemos_(sh) {
  var memos = {};
  var lr = sh.getLastRow(), lc = sh.getLastColumn();
  if (lr < 1 || lc < KEY_COL) return memos;
  sh.getRange(1, 1, lr, KEY_COL).getValues().forEach(function (r) {
    var key = String(r[KEY_COL - 1] || '');
    var memo = String(r[NCOL - 1] || '');
    if (key && memo) memos[key] = memo;
  });
  return memos;
}

function render_(ss, company) {
  var data = ensureData_(ss);
  var last = data.getLastRow();

  // 1. 広告ごとにまとめる
  var ads = {};
  if (last >= 2) {
    data.getRange(2, 1, last - 1, DATA_HEADERS.length).getValues().forEach(function (r) {
      if (String(r[0]) !== company) return;
      var id = String(r[1]);
      var a = ads[id];
      if (!a) a = ads[id] = { id: id, title: r[2], start: dstr_(r[3]), end: dstr_(r[4]), status: r[5], got: '', days: [] };
      a.days.push({ date: dstr_(r[6]), disp: Number(r[7]) || 0, clk: Number(r[8]) || 0, app: Number(r[10]) || 0, bud: Number(r[11]) || 0 });
      var g = dstr_(r[12]);
      if (g > a.got) a.got = g;
    });
  }
  var list = Object.keys(ads).map(function (k) { return ads[k]; });
  list.sort(function (a, b) {
    if (a.start !== b.start) return a.start < b.start ? 1 : -1;
    return Number(b.id) - Number(a.id);
  });

  // 応募者一覧があるときは、応募数・応募日を実際の応募日時で集計し直す
  var ents = readEntries_(ss, company);
  var useEntries = ents.length > 0;
  var claimed = {};
  if (useEntries) {
    list.forEach(function (a) {
      var mine = ents.filter(function (e) {
        return !claimed[e.id] && e.date >= a.start && (!a.end || e.date <= a.end) && entryFits_(a.title, e);
      });
      mine.forEach(function (e) { claimed[e.id] = 1; });
      a.entries = mine;
      var byDate = {};
      mine.forEach(function (e) { byDate[e.date] = (byDate[e.date] || 0) + 1; });
      a.days.forEach(function (d) { d.app = byDate[d.date] || 0; delete byDate[d.date]; });
      Object.keys(byDate).forEach(function (k) { a.days.push({ date: k, disp: 0, clk: 0, app: byDate[k], bud: 0 }); });
    });
  }

  var sh = companySheet_(ss, company);
  var memos = readMemos_(sh);

  // 2. 表の中身を組み立てる
  var rows = [], blocks = [], notes = [];   // notes：{r:行, c:列, t:メモ}
  function blank() { var r = []; for (var i = 0; i < KEY_COL; i++) r.push(''); return r; }

  var r1 = blank();
  r1[0] = company + '　AirWORK広告運用レポート';
  r1[NCOL - 1] = '更新 ' + nowJst_();
  rows.push(r1);
  rows.push(blank());

  list.forEach(function (a) {
    a.days.sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; });
    var t = rows.length + 1;
    var n = a.days.length;

    var appDays = [], appSum = 0;
    a.days.forEach(function (d) {
      if (d.app > 0) { var m = ymd_(d.date); appDays.push(m[1] + '/' + m[2]); appSum += d.app; }
    });

    var appText = appDays.length ? '応募のあった日：' + appDays.join('、') + '（計' + appSum + '件）' : '応募のあった日：なし';
    if (useEntries) {
      appText = a.entries.length ? '応募：' + a.entries.map(entryLabel_).join('、') + '（計' + a.entries.length + '件）' : '応募：なし';
    }

    var tr = blank();
    tr[0] = a.title;
    rows.push(tr);

    var ir = blank();
    ir[0] = '掲載期間　' + (a.start || '-') + ' 〜 ' + (a.end || '') + (a.status ? '（' + a.status + '）' : '') +
      '　　' + appText;
    ir[NCOL - 1] = a.got ? '取得 ' + a.got : '';
    rows.push(ir);

    var hr = blank();
    for (var h = 0; h < NCOL; h++) hr[h] = HEAD[h];
    rows.push(hr);

    var d0 = rows.length + 1;
    var tot = d0 + n;
    a.days.forEach(function (d, i) {
      var rr = d0 + i;
      var m = ymd_(d.date);
      var key = a.id + '|' + d.date.replace(/\//g, '');
      var row = blank();
      row[0] = '=DATE(' + m.join(',') + ')';
      row[1] = d.disp;
      row[2] = d.clk;
      row[3] = '=IFERROR(C' + rr + '/B' + rr + ',0)';
      row[4] = d.app;
      row[5] = '=IFERROR(E' + rr + '/C' + rr + ',0)';
      row[6] = d.bud;
      row[7] = '=IFERROR(G' + rr + '/C' + rr + ',0)';
      row[8] = '=IF(E' + rr + '=0,"-",G' + rr + '/E' + rr + ')';
      row[NCOL - 1] = memos[key] || '';
      row[KEY_COL - 1] = key;
      rows.push(row);
      if (useEntries && a.entries) {
        var dn = a.entries.filter(function (e) { return e.date === d.date; }).map(entryNote_);
        if (dn.length) notes.push({ r: rr, c: 5, t: dn.join('\n') });
      }
    });

    var sum = function (col) { return '=SUM(' + col + d0 + ':' + col + (tot - 1) + ')'; };
    var totRow = blank();
    totRow[0] = '合計';
    totRow[1] = sum('B');
    totRow[2] = sum('C');
    totRow[3] = '=IFERROR(C' + tot + '/B' + tot + ',0)';
    totRow[4] = sum('E');
    totRow[5] = '=IFERROR(E' + tot + '/C' + tot + ',0)';
    totRow[6] = sum('G');
    totRow[7] = '=IFERROR(G' + tot + '/C' + tot + ',0)';
    totRow[8] = '=IF(E' + tot + '=0,"-",G' + tot + '/E' + tot + ')';
    rows.push(totRow);
    rows.push(blank());
    rows.push(blank());

    blocks.push({ t: t, d0: d0, n: n, tot: tot });
  });

  var extra = null;
  if (useEntries) {
    var un = ents.filter(function (e) { return !claimed[e.id]; });
    if (un.length) {
      var et = rows.length + 1;
      var etr = blank();
      etr[0] = '広告に紐づかなかった応募（' + un.length + '件）';
      rows.push(etr);
      un.forEach(function (e) {
        var er = blank();
        er[0] = entryLabel_(e) + '　' + [e.emp, e.job].filter(function (x) { return x; }).join(' ');
        rows.push(er);
        notes.push({ r: rows.length, c: 1, t: ymd_(e.date).slice(0, 3).join('/') + ' ' + entryNote_(e) });
      });
      rows.push(blank());
      extra = { t: et, n: un.length };
    }
  }

  if (!list.length && !extra) {
    var nr = blank();
    nr[0] = 'まだデータがありません。Airwork の広告ページで保存ボタンを押してください。';
    rows.push(nr);
  }

  // 3. 書き込む
  var total = rows.length;
  if (sh.getMaxRows() < total + 5) sh.insertRowsAfter(sh.getMaxRows(), total + 5 - sh.getMaxRows());
  if (sh.getMaxColumns() < KEY_COL) sh.insertColumnsAfter(sh.getMaxColumns(), KEY_COL - sh.getMaxColumns());
  var full = sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns());
  full.breakApart();
  full.clear();
  try { full.clearNote(); } catch (e) {}
  sh.setConditionalFormatRules([]);
  sh.getRange(1, 1, total, KEY_COL).setValues(rows);
  notes.forEach(function (n) { sh.getRange(n.r, n.c).setNote(n.t); });

  // 4. 見た目（文字は左端に寄せず中央、縦も中央にそろえる）
  sh.setHiddenGridlines(true);
  var body = sh.getRange(1, 1, total, NCOL);
  body.setHorizontalAlignment('center').setVerticalAlignment('middle').setFontSize(10);
  sh.getRange(1, NCOL, total, 1).setHorizontalAlignment('left').setWrap(true);

  sh.getRange(1, 1, total, 1).setNumberFormat('yyyy/MM/dd(ddd)');
  [[2, '#,##0"回"'], [3, '#,##0"回"'], [4, '0.00%'], [5, '#,##0"件"'], [6, '0.00%'],
   [7, '#,##0"円"'], [8, '#,##0"円"'], [9, '#,##0"円"']].forEach(function (c) {
    sh.getRange(1, c[0], total, 1).setNumberFormat(c[1]);
  });

  sh.getRange(1, 1, 1, NCOL - 1).merge();
  sh.getRange(1, 1).setHorizontalAlignment('left').setFontSize(14).setFontWeight('bold').setFontColor(NAVY);
  sh.getRange(1, NCOL).setHorizontalAlignment('right').setFontSize(8).setFontColor('#9aa0a6');
  sh.setRowHeight(1, 34);

  blocks.forEach(function (b) {
    sh.getRange(b.t, 1, 1, NCOL - 1).merge();
    sh.getRange(b.t, 1).setHorizontalAlignment('left').setFontSize(13).setFontWeight('bold').setFontColor(NAVY);
    sh.setRowHeight(b.t, 32);
    sh.getRange(b.t + 1, 1, 1, NCOL - 1).merge();
    sh.getRange(b.t + 1, 1).setHorizontalAlignment('left').setFontSize(10).setFontColor('#3c4858');
    sh.getRange(b.t + 1, NCOL).setHorizontalAlignment('right').setFontSize(8).setFontColor('#9aa0a6');
    styleHeader_(sh.getRange(b.t + 2, 1, 1, NCOL));
    sh.getRange(b.d0, 1, b.n + 1, NCOL)
      .setBorder(true, true, true, true, false, true, '#d0d7e2', SpreadsheetApp.BorderStyle.SOLID);
    sh.getRange(b.tot, 1, 1, NCOL).setFontWeight('bold').setBackground('#dfe8f5')
      .setBorder(true, null, null, null, null, null, NAVY, SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
  });

  if (extra) {
    sh.getRange(extra.t, 1, 1, NCOL - 1).merge();
    sh.getRange(extra.t, 1).setHorizontalAlignment('left').setFontSize(13).setFontWeight('bold').setFontColor(NAVY);
    sh.setRowHeight(extra.t, 32);
    for (var k = 1; k <= extra.n; k++) {
      sh.getRange(extra.t + k, 1, 1, NCOL - 1).merge();
      sh.getRange(extra.t + k, 1).setHorizontalAlignment('left').setFontSize(10).setFontColor('#3c4858');
    }
  }

  var rules = [];
  var bodyRange = sh.getRange(3, 1, Math.max(total - 2, 1), NCOL);
  var dateRange = sh.getRange(3, 1, Math.max(total - 2, 1), 1);
  rules.push(SpreadsheetApp.newConditionalFormatRule().setRanges([bodyRange])
    .whenFormulaSatisfied('=AND(ISNUMBER($A3),$E3>0)').setBackground('#e6f4ea').build());
  rules.push(SpreadsheetApp.newConditionalFormatRule().setRanges([dateRange])
    .whenFormulaSatisfied('=AND(ISNUMBER($A3),WEEKDAY($A3,2)=6)').setBackground('#e3eefc').build());
  rules.push(SpreadsheetApp.newConditionalFormatRule().setRanges([dateRange])
    .whenFormulaSatisfied('=AND(ISNUMBER($A3),WEEKDAY($A3,2)=7)').setBackground('#fde7e4').build());
  sh.setConditionalFormatRules(rules);

  sh.setColumnWidth(1, 150);
  for (var c = 2; c <= 9; c++) sh.setColumnWidth(c, 105);
  sh.setColumnWidth(NCOL, 320);
  sh.hideColumns(KEY_COL);
  return { blocks: blocks.length };
}

/* ---------- 受け口 ---------- */

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    var p = JSON.parse(e.postData.contents);
    // 求人原稿PDF保存（Tampermonkey「求人原稿PDF保存」）からの送信は、そちらの処理へ回す
    if (p.fields) return savePdf_(p);
    // 求人ボックスの有料配信レポート（Tampermonkey「求人ボックス → シート」）
    if (p.action === 'kbx_report') return kbxReport_(p);
    if (!p.company_name) return out_({ status: 'error', message: '社名が空です' });
    if (COMPANIES.indexOf(p.company_name) === -1) {
      return out_({ status: 'error', message: '未登録の社名です：' + p.company_name + '（GAS の COMPANIES に追加してください）' });
    }
    var ss = masterSs_();

    // Airwork の応募者一覧（氏名はメモ用）を取り込み、社名タブを作り直す
    if (p.action === 'entries') {
      var er = storeEntries_(ss, p.company_name, p.entries);
      if (!er.count) return out_({ status: 'error', message: '取り込める応募がありませんでした（応募者一覧の画面で押してください）' });
      render_(ss, p.company_name);
      return out_({ status: 'success', entries_count: er.count, added: er.added, tab: p.company_name });
    }

    // 一括保存の最後に、社名タブだけ作り直す
    if (p.action === 'rebuild') {
      render_(ss, p.company_name);
      return out_({ status: 'success', rebuilt: true });
    }

    if (!p.campaign_name) return out_({ status: 'error', message: '広告名が空です' });
    var m = String(p.campaign_name).match(/広告番号[：:]\s*(\d+)/);
    if (!m) return out_({ status: 'error', message: '広告番号を取得できませんでした' });

    var res = storeAd_(ss, p, m[1]);
    if (!res.count) {
      return out_({ status: 'error', message: '日別推移の表が画面になく、保存しませんでした（広告の詳細ページで押してください）' });
    }
    if (!p.skip_report) render_(ss, p.company_name);
    return out_({ status: 'success', campaign_action: res.action, daily_count: res.count, tab: p.company_name });
  } catch (err) {
    return out_({ status: 'error', message: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

/* ---------- エディタで実行する関数 ---------- */

/** 初回と保存先を変えたときに実行：保存先のスプレッドシートを決め、社名タブを作る（アクセス許可の承認も兼ねる） */
function setup() {
  var props = PropertiesService.getScriptProperties();
  var ss = null;
  if (MASTER_SHEET_ID) {
    ss = SpreadsheetApp.openById(MASTER_SHEET_ID);
  } else {
    // このスクリプトが入っているスプレッドシートを、そのまま保存先にする
    try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { ss = null; }
    if (!ss) {
      var id = props.getProperty('MASTER_ID');
      ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.create(MASTER_TITLE);
    }
  }
  props.setProperty('MASTER_ID', ss.getId());
  ss.setSpreadsheetLocale('ja_JP');
  ss.setSpreadsheetTimeZone('Asia/Tokyo');
  ensureData_(ss);
  ensureEntries_(ss);
  COMPANIES.forEach(function (c) { render_(ss, c); });
  var first = ss.getSheetByName('シート1');
  if (first && ss.getSheets().length > 1 && first.getLastRow() <= 1) {
    try { ss.deleteSheet(first); } catch (e) {}
  }
  Logger.log('保存先：' + ss.getUrl());
}

/** 全社の社名タブを作り直したいときに実行 */
function rebuildAll() {
  var ss = masterSs_();
  COMPANIES.forEach(function (c) { render_(ss, c); });
}
