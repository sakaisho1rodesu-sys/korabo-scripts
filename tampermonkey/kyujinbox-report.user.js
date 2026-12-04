// ==UserScript==
// @name         求人ボックス → シート
// @namespace    korabo
// @version      1.0
// @updateURL    https://raw.githubusercontent.com/sakaisho1rodesu-sys/korabo-scripts/main/tampermonkey/kyujinbox-report.user.js
// @downloadURL  https://raw.githubusercontent.com/sakaisho1rodesu-sys/korabo-scripts/main/tampermonkey/kyujinbox-report.user.js
// @description  求人ボックス採用ボードの「有料配信状況」で、全求人の日別レポートを Airwork と同じスプレッドシートに保存する
// @match        https://saiyo.kyujinbox.com/ad*
// @match        https://saiyo.kyujinbox.com/campaign_list*
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      script.google.com
// @connect      script.googleusercontent.com
// ==/UserScript==

(function () {
  'use strict';
  const DAYS = 92;   // 何日前から取るか（約3か月）

  const pad = n => ('0' + n).slice(-2);
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const num = s => { const m = String(s || '').replace(/[,¥\s]/g, '').match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : 0; };

  function setting(key, label, def) {
    let v = GM_getValue(key, '');
    if (!v) { v = (prompt(label, def || '') || '').trim(); if (v) GM_setValue(key, v); }
    return v;
  }

  async function getDoc(url) {
    const r = await fetch(url, { credentials: 'include' });
    return new DOMParser().parseFromString(await r.text(), 'text/html');
  }

  const Q = (kn, g, from, to) => `/ad?g=${g}&cf=&ici=1&cc=&kn=${encodeURIComponent(kn)}&haf=&hif=&hdf=&from=${from}&to=${to}&ps=6&s=&st=&pg=&li=100&limit=100&dl=`;

  // 求人別の一覧から、求人番号・タイトル・勤務地・状態を集める
  async function jobList(from, to) {
    const d = await getDoc(Q('', '', from, to));
    const jobs = [], seen = {};
    d.querySelectorAll('table.ReportTable tbody tr').forEach(tr => {
      const a = tr.querySelector('a[href*="kn="]');
      const kn = a && (a.getAttribute('href').match(/[?&]kn=([\w-]+)/) || [])[1];
      if (!kn || seen[kn]) return;
      seen[kn] = 1;
      const c = [...tr.children].map(x => x.textContent.replace(/\s+/g, ' ').trim());
      jobs.push({ kn, title: a.textContent.trim(), place: c[1] || '', status: c[2] || '' });
    });
    return jobs;
  }

  // 1求人の日別（日付・表示・クリック・費用・応募・アクション）
  async function jobDays(kn, from, to) {
    const d = await getDoc(Q(kn, 3, from, to));
    const days = [];
    d.querySelectorAll('table.ReportTable tbody tr').forEach(tr => {
      const c = [...tr.children].map(x => x.textContent.trim());
      if (!/^\d{4}\/\d{1,2}\/\d{1,2}/.test(c[0] || '')) return;
      // 列：日付, 表示, クリック, CTR, 平均CPC, 費用, 応募, アクション, 応募率, 応募単価
      days.push([c[0].slice(0, 10), num(c[1]), num(c[2]), num(c[5]), num(c[6]), num(c[7])]);
    });
    return days;
  }

  /* ---------- パネル ---------- */
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:14px;bottom:14px;width:220px;z-index:2147483647;background:#fff;color:#202124;border:2px solid #1a73e8;border-radius:8px;box-shadow:0 4px 14px rgba(0,0,0,.3);padding:8px;font:12px/1.5 -apple-system,"Hiragino Sans",sans-serif';
  box.innerHTML = '<div style="font-weight:700;color:#1a73e8;margin-bottom:4px">求人ボックス → シート</div>' +
    '<div id="kbr-info" style="white-space:pre-line;margin-bottom:6px">直近約3か月の日別を、全求人まとめて保存します</div>' +
    '<button id="kbr-btn" style="display:block;width:100%;padding:7px;font-weight:700;background:#1a73e8;color:#fff;border:0;border-radius:5px;cursor:pointer">シートに保存</button>' +
    '<div id="kbr-res" style="white-space:pre-line;margin-top:6px"></div>';
  document.body.appendChild(box);
  const info = box.querySelector('#kbr-info'), btn = box.querySelector('#kbr-btn'), res = box.querySelector('#kbr-res');
  btn.addEventListener('contextmenu', e => { e.preventDefault(); if (confirm('GASのURLと社名の設定を消しますか？')) { GM_setValue('gasUrl', ''); GM_setValue('company', ''); } });

  btn.addEventListener('click', async () => {
    const gasUrl = setting('gasUrl', 'GASのWebアプリURL（…/exec。Airworkと同じもの）を入れてください');
    if (!gasUrl) return;
    const company = setting('company', 'シートのタブに使う社名を入れてください（例：クボタ）');
    if (!company) return;
    btn.disabled = true; btn.style.opacity = '.6'; res.textContent = '';
    try {
      const to = new Date(), fromD = new Date(Date.now() - DAYS * 864e5);
      const from = ymd(fromD), toS = ymd(to);
      info.textContent = '求人の一覧を読み込み中…';
      const jobs = await jobList(from, toS);
      if (!jobs.length) throw new Error('求人が見つかりませんでした');
      for (let i = 0; i < jobs.length; i++) {
        info.textContent = `日別を読み込み中 ${i + 1} / ${jobs.length}\n${jobs[i].title.slice(0, 24)}…`;
        jobs[i].days = await jobDays(jobs[i].kn, from, toS);
        await new Promise(r => setTimeout(r, 400));
      }
      info.textContent = 'シートに保存しています…';
      const r = await new Promise((ok, ng) => GM_xmlhttpRequest({
        method: 'POST', url: gasUrl, anonymous: true, timeout: 120000,
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        data: JSON.stringify({ action: 'kbx_report', company, jobs }),
        onload: ok, onerror: () => ng(new Error('GASに接続できませんでした')), ontimeout: () => ng(new Error('GASの応答がありません'))
      }));
      let j; try { j = JSON.parse(r.responseText); } catch (e) { throw new Error('GASの応答を読めませんでした'); }
      if (j.status !== 'success') throw new Error(j.message || '保存できませんでした');
      info.textContent = `保存しました（${j.jobs}求人・${j.days}日分）\nタブ：${j.tab}`;
      res.innerHTML = `<a href="${j.url}" target="_blank" rel="noopener" style="display:block;text-align:center;padding:7px;background:#1e8e3e;color:#fff;border-radius:5px;text-decoration:none;font-weight:700">シートを開く</a>`;
    } catch (e) {
      res.style.color = '#d93025'; res.textContent = '⚠ ' + e.message;
      info.textContent = '直近約3か月の日別を、全求人まとめて保存します';
    } finally {
      btn.disabled = false; btn.style.opacity = '1';
    }
  });
})();
