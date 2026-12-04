/**
 * 求人ボックスレポート.gs  Ver1.0（2026-12-05）
 *
 * Tampermonkey「求人ボックス → シート」から届いた日別の数値を、Airwork と同じスプレッドシートに保存する。
 *   _求人ボックス … 保存した日別データの元（社名×求人番号×日付で1行）。非表示。手で触らない
 *   {社名}（求人ボックス） … 求人ごとに「見出し → 日別 → 合計」のかたまりを並べたレポート。
 *                            手で入力してよいのは「メモ」列だけ（再保存しても消えない）
 * 受け口は Airwork.gs の doPost（action が kbx_report のときにここへ回す）。
 * Airwork.gs の masterSs_ / styleHeader_ / dstr_ / NAVY を使う。
 */

var KBR = {
  DATA: '_求人ボックス',
  HEAD: ['社名', '求人番号', '求人タイトル', '勤務地', '状態', '日付', '表示回数', 'クリック数', '費用', '応募数', 'アクション数', '取得日'],
  VIEW: ['日付', '表示回数', 'クリック数', 'クリック率', '応募数', '応募率', '費用', 'クリック単価', '応募単価', 'メモ'],
  NCOL: 10,
  KEY: 11
};

function kbxReport_(p) {
  var company = String(p.company || '').trim();
  if (!company) return out_({ status: 'error', message: '社名が空です' });
  var ss = masterSs_();
  var sh = kbrData_(ss);
  var today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd');

  var last = sh.getLastRow();
  var rows = last >= 2 ? sh.getRange(2, 1, last - 1, KBR.HEAD.length).getValues() : [];
  var drop = {}, add = [], days = 0;
  (p.jobs || []).forEach(function (j) {
    (j.days || []).forEach(function (d) {
      var date = dstr_(d[0]);
      if (!date) return;
      drop[company + '|' + j.kn + '|' + date] = 1;
      add.push([company, String(j.kn), j.title || '', j.place || '', j.status || '', date,
        Number(d[1]) || 0, Number(d[2]) || 0, Number(d[3]) || 0, Number(d[4]) || 0, Number(d[5]) || 0, today]);
      days++;
    });
  });
  if (!add.length) return out_({ status: 'error', message: '保存できる日別データがありませんでした' });
  var keep = rows.filter(function (r) { return !drop[String(r[0]) + '|' + String(r[1]) + '|' + dstr_(r[5])]; });
  var all = keep.concat(add);
  if (last >= 2) sh.getRange(2, 1, last - 1, KBR.HEAD.length).clear();
  [2, 6, 12].forEach(function (c) { sh.getRange(2, c, all.length, 1).setNumberFormat('@'); });
  sh.getRange(2, 1, all.length, KBR.HEAD.length).setValues(all);

  var tab = kbrRender_(ss, company);
  return out_({ status: 'success', jobs: (p.jobs || []).length, days: days, tab: tab.getName(), url: ss.getUrl() + '#gid=' + tab.getSheetId() });
}

function kbrData_(ss) {
  var sh = ss.getSheetByName(KBR.DATA) || ss.insertSheet(KBR.DATA);
  var h = sh.getRange(1, 1, 1, KBR.HEAD.length);
  h.setValues([KBR.HEAD]);
  styleHeader_(h);
  sh.setFrozenRows(1);
  try { sh.hideSheet(); } catch (e) {}
  return sh;
}

function kbrRender_(ss, company) {
  var data = kbrData_(ss), last = data.getLastRow();
  var jobs = {};
  if (last >= 2) data.getRange(2, 1, last - 1, KBR.HEAD.length).getValues().forEach(function (r) {
    if (String(r[0]) !== company) return;
    var kn = String(r[1]);
    var j = jobs[kn] || (jobs[kn] = { kn: kn, title: r[2], place: r[3], status: r[4], got: '', days: [] });
    j.title = r[2] || j.title; j.place = r[3] || j.place; j.status = r[4] || j.status;
    j.days.push({ date: dstr_(r[5]), imp: Number(r[6]) || 0, clk: Number(r[7]) || 0, cost: Number(r[8]) || 0, app: Number(r[9]) || 0 });
    var g = dstr_(r[11]); if (g > j.got) j.got = g;
  });
  var list = Object.keys(jobs).map(function (k) { return jobs[k]; });
  list.sort(function (a, b) { return a.kn < b.kn ? -1 : 1; });

  var name = company + '（求人ボックス）';
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  // 手入力のメモ（求人番号|日付 をキーに）
  var memos = {}, lr = sh.getLastRow();
  if (lr >= 1 && sh.getLastColumn() >= KBR.KEY) sh.getRange(1, 1, lr, KBR.KEY).getValues().forEach(function (r) {
    if (r[KBR.KEY - 1] && r[KBR.NCOL - 1]) memos[String(r[KBR.KEY - 1])] = String(r[KBR.NCOL - 1]);
  });

  var rows = [], blocks = [];
  function blank() { var r = []; for (var i = 0; i < KBR.KEY; i++) r.push(''); return r; }
  var r1 = blank(); r1[0] = company + '　求人ボックス有料配信レポート'; r1[KBR.NCOL - 1] = '更新 ' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm');
  rows.push(r1, blank());

  list.forEach(function (j) {
    j.days.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    // 配信の無い日が続く頭と尻尾は省く
    var s = 0, e = j.days.length - 1;
    while (s <= e && !j.days[s].imp && !j.days[s].clk && !j.days[s].cost && !j.days[s].app) s++;
    while (e >= s && !j.days[e].imp && !j.days[e].clk && !j.days[e].cost && !j.days[e].app) e--;
    var ds = j.days.slice(s, e + 1);
    if (!ds.length) return;
    var t = rows.length + 1;
    var tr = blank(); tr[0] = j.title; rows.push(tr);
    var appSum = ds.reduce(function (a, d) { return a + d.app; }, 0);
    var ir = blank(); ir[0] = '求人番号 ' + j.kn + '　' + (j.place || '') + (j.status ? '（' + j.status + '）' : '') + '　　期間 ' + ds[0].date + ' 〜 ' + ds[ds.length - 1].date + '　応募 ' + appSum + '件';
    ir[KBR.NCOL - 1] = j.got ? '取得 ' + j.got : ''; rows.push(ir);
    var hr = blank(); KBR.VIEW.forEach(function (v, i) { hr[i] = v; }); rows.push(hr);
    var d0 = rows.length + 1;
    ds.forEach(function (d, i) {
      var rr = d0 + i, m = d.date.split('/'), key = j.kn + '|' + d.date.replace(/\//g, '');
      var row = blank();
      row[0] = '=DATE(' + Number(m[0]) + ',' + Number(m[1]) + ',' + Number(m[2]) + ')';
      row[1] = d.imp; row[2] = d.clk; row[3] = '=IFERROR(C' + rr + '/B' + rr + ',0)';
      row[4] = d.app; row[5] = '=IFERROR(E' + rr + '/C' + rr + ',0)'; row[6] = d.cost;
      row[7] = '=IFERROR(G' + rr + '/C' + rr + ',0)'; row[8] = '=IF(E' + rr + '=0,"-",G' + rr + '/E' + rr + ')';
      row[KBR.NCOL - 1] = memos[key] || ''; row[KBR.KEY - 1] = key;
      rows.push(row);
    });
    var tot = d0 + ds.length, sum = function (c) { return '=SUM(' + c + d0 + ':' + c + (tot - 1) + ')'; };
    var tt = blank(); tt[0] = '合計'; tt[1] = sum('B'); tt[2] = sum('C'); tt[3] = '=IFERROR(C' + tot + '/B' + tot + ',0)';
    tt[4] = sum('E'); tt[5] = '=IFERROR(E' + tot + '/C' + tot + ',0)'; tt[6] = sum('G');
    tt[7] = '=IFERROR(G' + tot + '/C' + tot + ',0)'; tt[8] = '=IF(E' + tot + '=0,"-",G' + tot + '/E' + tot + ')';
    rows.push(tt, blank(), blank());
    blocks.push({ t: t, d0: d0, n: ds.length, tot: tot });
  });
  if (!blocks.length) { var nr = blank(); nr[0] = 'まだ配信実績のある日がありません。'; rows.push(nr); }

  var total = rows.length;
  if (sh.getMaxRows() < total + 5) sh.insertRowsAfter(sh.getMaxRows(), total + 5 - sh.getMaxRows());
  if (sh.getMaxColumns() < KBR.KEY) sh.insertColumnsAfter(sh.getMaxColumns(), KBR.KEY - sh.getMaxColumns());
  var full = sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns());
  full.breakApart(); full.clear(); sh.setConditionalFormatRules([]);
  sh.getRange(1, 1, total, KBR.KEY).setValues(rows);

  sh.setHiddenGridlines(true);
  sh.getRange(1, 1, total, KBR.NCOL).setHorizontalAlignment('center').setVerticalAlignment('middle').setFontSize(10);
  sh.getRange(1, KBR.NCOL, total, 1).setHorizontalAlignment('left').setWrap(true);
  sh.getRange(1, 1, total, 1).setNumberFormat('yyyy/MM/dd(ddd)');
  [[2, '#,##0"回"'], [3, '#,##0"回"'], [4, '0.00%'], [5, '#,##0"件"'], [6, '0.00%'], [7, '#,##0"円"'], [8, '#,##0"円"'], [9, '#,##0"円"']]
    .forEach(function (c) { sh.getRange(1, c[0], total, 1).setNumberFormat(c[1]); });
  sh.getRange(1, 1, 1, KBR.NCOL - 1).merge();
  sh.getRange(1, 1).setHorizontalAlignment('left').setFontSize(14).setFontWeight('bold').setFontColor(NAVY);
  sh.getRange(1, KBR.NCOL).setHorizontalAlignment('right').setFontSize(8).setFontColor('#9aa0a6');
  blocks.forEach(function (b) {
    sh.getRange(b.t, 1, 1, KBR.NCOL - 1).merge();
    sh.getRange(b.t, 1).setHorizontalAlignment('left').setFontSize(13).setFontWeight('bold').setFontColor(NAVY).setWrap(true);
    sh.setRowHeight(b.t, 32);
    sh.getRange(b.t + 1, 1, 1, KBR.NCOL - 1).merge();
    sh.getRange(b.t + 1, 1).setHorizontalAlignment('left').setFontColor('#3c4858');
    sh.getRange(b.t + 1, KBR.NCOL).setHorizontalAlignment('right').setFontSize(8).setFontColor('#9aa0a6');
    styleHeader_(sh.getRange(b.t + 2, 1, 1, KBR.NCOL));
    sh.getRange(b.d0, 1, b.n + 1, KBR.NCOL).setBorder(true, true, true, true, false, true, '#d0d7e2', SpreadsheetApp.BorderStyle.SOLID);
    sh.getRange(b.tot, 1, 1, KBR.NCOL).setFontWeight('bold').setBackground('#dfe8f5')
      .setBorder(true, null, null, null, null, null, NAVY, SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
  });
  var body = sh.getRange(3, 1, Math.max(total - 2, 1), KBR.NCOL), dcol = sh.getRange(3, 1, Math.max(total - 2, 1), 1);
  sh.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().setRanges([body]).whenFormulaSatisfied('=AND(ISNUMBER($A3),$E3>0)').setBackground('#e6f4ea').build(),
    SpreadsheetApp.newConditionalFormatRule().setRanges([dcol]).whenFormulaSatisfied('=AND(ISNUMBER($A3),WEEKDAY($A3,2)=6)').setBackground('#e3eefc').build(),
    SpreadsheetApp.newConditionalFormatRule().setRanges([dcol]).whenFormulaSatisfied('=AND(ISNUMBER($A3),WEEKDAY($A3,2)=7)').setBackground('#fde7e4').build()
  ]);
  sh.setColumnWidth(1, 150);
  for (var c = 2; c <= 9; c++) sh.setColumnWidth(c, 105);
  sh.setColumnWidth(KBR.NCOL, 320);
  sh.hideColumns(KBR.KEY);
  return sh;
}
