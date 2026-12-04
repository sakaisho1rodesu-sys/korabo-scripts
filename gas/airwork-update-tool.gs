/**
 * 更新ツール.gs  Ver1.1（2026-12-05）新しい .gs / .html ファイルは追加する（Ver の書かれたものだけ）
 * 更新ツール.gs  Ver1.0（2026-12-04）Airwork レポート＋求人原稿PDF保存 用（藤川案件の 更新ツール.gs Ver1.0 を元に作成）
 *
 * ドライブの「GAS更新_受け渡し_Airwork」フォルダに置かれたファイルを、このプロジェクトに反映し、
 * Webアプリ（Airwork・求人原稿PDF保存の受け口）を新しいバージョンでデプロイし直す。
 * 受け渡しフォルダは upd_トリガー設定 を実行したときに自動で作る（IDはスクリプト プロパティ UPD_FOLDER_ID に保存）。
 * Claude がフォルダにファイルを置く → 30分おきのトリガーで upd_自動反映 が拾う。
 *
 * 安全のための決まり
 *   ・ファイル名がプロジェクト内のファイルと同じもの（例：index.html、コード.gs）だけを反映する。知らない名前は反映しない
 *   ・中身に「Ver」の版数が無いもの、極端に短いもの（200文字未満）は反映しない
 *   ・反映したファイルは「反映済み」フォルダへ移し、日時を名前の先頭に付ける。結果はこのスプレッドシートの「更新ログ」タブに残す
 *   ・デプロイIDは書かず、Webアプリのデプロイ（HEAD以外で最新のもの）を自動で探して更新する
 *   ・プロジェクトの更新はファイル一覧をまるごと送る仕様なので、反映しないファイルは今の中身をそのまま送り返す
 *
 * 関数
 *   upd_自動反映      … フォルダを見て反映（トリガーから呼ばれる。手で実行してもよい）
 *   upd_トリガー設定  … 受け渡しフォルダを用意し、30分おきのトリガーを作る（1回だけ実行。ログにフォルダのURLが出る）
 *   upd_APIテスト     … APIが使えるかの確認
 */

var UPD = {
  受け渡しフォルダ名: 'GAS更新_受け渡し_Airwork',
  反映済みフォルダ名: '反映済み',
  ログタブ: '更新ログ',
  間隔分: 30
};

// 受け渡しフォルダ（無ければマイドライブ直下に作り、IDを覚えておく）
function updFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('UPD_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  var f = DriveApp.getRootFolder().createFolder(UPD.受け渡しフォルダ名);
  props.setProperty('UPD_FOLDER_ID', f.getId());
  return f;
}

function upd_トリガー設定() {
  var f = updFolder_();
  Logger.log('受け渡しフォルダ：' + f.getUrl());
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'upd_自動反映') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('upd_自動反映').timeBased().everyMinutes(UPD.間隔分).create();
  Logger.log(UPD.間隔分 + '分おきに upd_自動反映 を設定しました');
}

function upd_自動反映() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    var folder = updFolder_();
    var it = folder.getFiles(), incoming = [];
    while (it.hasNext()) incoming.push(it.next());
    if (!incoming.length) return;                         // 新しいファイルが無ければ何もしない

    var base = 'https://script.googleapis.com/v1/projects/' + ScriptApp.getScriptId();
    var cur = updApi_('get', base + '/content');
    var files = cur.files, byName = {};
    files.forEach(function (f) { byName[f.name + (f.type === 'HTML' ? '.html' : f.type === 'JSON' ? '.json' : '.gs')] = f; });

    var done = [], logs = [];
    incoming.forEach(function (file) {
      var name = file.getName(), f = byName[name];
      var text = file.getBlob().getDataAsString('UTF-8');
      var ver = (text.match(/Ver\s*([\d.]+)/) || [])[1] || '';
      if (!f && /\.(gs|html)$/.test(name) && text.length >= 200 && ver) {   // 新しいファイルは追加する
        var nf = { name: name.replace(/\.(gs|html)$/, ''), type: /\.html$/.test(name) ? 'HTML' : 'SERVER_JS', source: text };
        files.push(nf); byName[name] = nf;
        logs.push([name, ver, '反映（新規追加）']); done.push(file); return;
      }
      var ng = !f ? 'プロジェクトに同じ名前のファイルがありません'
        : f.type === 'JSON' ? 'appsscript.json は自動では反映しません'
        : text.length < 200 ? '中身が短すぎます'
        : !ver ? '版数（Ver）が見つかりません' : '';
      if (ng) { logs.push([name, ver, '反映しない：' + ng]); return; }
      if (f.source === text) { logs.push([name, ver, '変更なし']); done.push(file); return; }
      f.source = text;
      logs.push([name, ver, '反映']);
      done.push(file);
    });

    var changed = logs.some(function (l) { return /^反映(（新規追加）)?$/.test(l[2]); }), verNo = '';
    if (changed) {
      updApi_('put', base + '/content', { files: files });
      var desc = '自動反映 ' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') + ' ' +
        logs.filter(function (l) { return /^反映(（新規追加）)?$/.test(l[2]); }).map(function (l) { return l[0] + ' Ver' + l[1]; }).join('、');
      var v = updApi_('post', base + '/versions', { description: desc.slice(0, 200) });
      verNo = v.versionNumber;
      updApi_('put', base + '/deployments/' + updDeployId_(base), {
        deploymentConfig: { scriptId: ScriptApp.getScriptId(), versionNumber: verNo, manifestFileName: 'appsscript', description: desc.slice(0, 200) }
      });
    }

    // 反映したファイルは「反映済み」へ（名前の先頭に日時）
    var stamp = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd_HHmm');
    var doneFolder = updSub_(folder, UPD.反映済みフォルダ名);
    done.forEach(function (file) { file.setName(stamp + '_' + file.getName()); file.moveTo(doneFolder); });
    updLog_(logs, verNo);
  } catch (e) {
    updLog_([['（全体）', '', 'エラー：' + (e && e.message ? e.message : e)]], '');
    throw e;
  } finally {
    lock.releaseLock();
  }
}

function updApi_(method, url, body) {
  var opt = { method: method, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true };
  if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  var r = UrlFetchApp.fetch(url, opt), code = r.getResponseCode();
  if (code < 200 || code >= 300) throw new Error('Apps Script API ' + method.toUpperCase() + ' ' + code + '：' + r.getContentText().slice(0, 300));
  return JSON.parse(r.getContentText() || '{}');
}

function updDeployId_(base) {
  var list = (updApi_('get', base + '/deployments').deployments || []).filter(function (d) {
    return d.deploymentConfig && d.deploymentConfig.versionNumber &&
      (d.entryPoints || []).some(function (e) { return e.entryPointType === 'WEB_APP'; });
  });
  if (!list.length) throw new Error('Webアプリのデプロイが見つかりません。先に「新しいデプロイ」でWebアプリを作ってください');
  list.sort(function (a, b) { return (b.updateTime || '').localeCompare(a.updateTime || ''); });
  return list[0].deploymentId;
}

function updSub_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function updLog_(rows, verNo) {
  if (!rows.length) return;
  var ss = masterSs_(), sh = ss.getSheetByName(UPD.ログタブ);   // Airwork のレポートと同じスプレッドシート
  if (!sh) {
    sh = ss.insertSheet(UPD.ログタブ);
    sh.getRange(1, 1, 1, 5).setValues([['日時', 'ファイル', '版数', '結果', 'デプロイ版']]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  var now = new Date();
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, 5).setValues(rows.map(function (r) { return [now, r[0], r[1], r[2], verNo]; }));
}

function upd_APIテスト() {
  var id = ScriptApp.getScriptId(), h = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
  var base = 'https://script.googleapis.com/v1/projects/' + id;
  [['ファイル一覧', base + '/content'], ['デプロイ一覧', base + '/deployments']].forEach(function (x) {
    var r = UrlFetchApp.fetch(x[1], { headers: h, muteHttpExceptions: true });
    var code = r.getResponseCode(), body = r.getContentText();
    if (code !== 200) { Logger.log('NG ' + x[0] + '（' + code + '）\n' + body.slice(0, 800)); return; }
    var j = JSON.parse(body);
    if (j.files) Logger.log('OK ファイル一覧：' + j.files.map(function (f) { return f.name + '（' + f.type + '）'; }).join('、'));
    if (j.deployments) Logger.log('OK デプロイ一覧：\n' + j.deployments.map(function (d) {
      return d.deploymentId + ' ／ ' + ((d.deploymentConfig || {}).description || '') + ' ／ 版 ' + ((d.deploymentConfig || {}).versionNumber || 'HEAD');
    }).join('\n'));
  });
}
