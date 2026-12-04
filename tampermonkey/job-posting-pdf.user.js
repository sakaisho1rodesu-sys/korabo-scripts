// ==UserScript==
// @name         求人原稿PDF保存
// @namespace    korabo
// @version      1.3
// @updateURL    https://raw.githubusercontent.com/sakaisho1rodesu-sys/korabo-scripts/main/tampermonkey/job-posting-pdf.user.js
// @downloadURL  https://raw.githubusercontent.com/sakaisho1rodesu-sys/korabo-scripts/main/tampermonkey/job-posting-pdf.user.js
// @description  Indeed・求人ボックス・Airworkの原稿画面にボタンを出し、原稿をPDFでDriveに保存。保存後は「フォルダを開く」「PDFを開く」ボタンを表示
// @match        https://employers.indeed.com/*
// @match        https://*.indeed.com/*
// @match        https://*.kyujinbox.com/*
// @match        https://ats.rct.airwork.net/job_offers/*
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_setClipboard
// @connect      script.google.com
// @connect      script.googleusercontent.com
// ==/UserScript==

(function () {
  'use strict';

  const H = location.hostname;
  const MEDIA = H.includes('kyujinbox') ? 'kyujinbox' : H.includes('airwork') ? 'Airwork' : 'indeed';
  const JOB_KEYS = ['職種', '求人タイトル', 'タイトル', '仕事タイトル', 'Job title'];
  const CO_KEYS = ['会社名', '企業名', '事業所名', '社名', 'Company'];

  /* ---------- 設定 ---------- */
  function setting(key, label) {
    let v = GM_getValue(key, '');
    if (!v) {
      v = (prompt(label) || '').trim();
      if (v) GM_setValue(key, v);
    }
    return v;
  }
  function resetSettings() {
    GM_setValue('gasUrl', ''); GM_setValue('token', '');
    alert('設定を消しました。次にボタンを押したとき入れ直してください。');
  }

  /* ---------- 原稿の読み取り ---------- */
  function visible(el) { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }

  function labelOf(el) {
    if (el.id) {
      const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (l && l.innerText.trim()) return l.innerText.trim();
    }
    if (el.getAttribute('aria-label')) return el.getAttribute('aria-label').trim();
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = by.split(' ').map(id => document.getElementById(id)?.innerText || '').join(' ').trim();
      if (t) return t;
    }
    const wrapLabel = el.closest('label');
    if (wrapLabel && wrapLabel.innerText.trim()) return wrapLabel.innerText.trim();
    // 近くの見出しテキストを上にたどって探す
    let node = el;
    for (let i = 0; i < 5 && node; i++) {
      node = node.parentElement;
      if (!node) break;
      const t = [...node.childNodes]
        .filter(c => c !== el && !(c.contains && c.contains(el)))
        .map(c => (c.innerText || c.textContent || '').trim())
        .find(s => s && s.length <= 30);
      if (t) return t;
    }
    return el.name || el.placeholder || '項目';
  }

  function valueOf(el) {
    if (el.tagName === 'SELECT') return el.selectedOptions[0]?.innerText.trim() || '';
    if (el.type === 'checkbox' || el.type === 'radio') return el.checked ? (labelOf(el) || 'あり') : '';
    if (el.isContentEditable) return el.innerText.trim();
    return (el.value || '').trim();
  }

  function collect() {
    const els = [...document.querySelectorAll('input, textarea, select, [contenteditable="true"]')]
      .filter(el => visible(el) && !['hidden', 'password', 'file', 'submit', 'button', 'search'].includes(el.type));
    const map = new Map();
    els.forEach(el => {
      const v = valueOf(el);
      if (!v) return;
      const isChoice = el.type === 'checkbox' || el.type === 'radio';
      const label = (isChoice ? labelOf(el.closest('fieldset') || el.parentElement?.parentElement || el) : labelOf(el))
        .split('\n')[0].slice(0, 30);
      const prev = map.get(label);
      map.set(label, prev ? prev + (isChoice ? '、' : '\n') + v : v);
    });
    let fields = [...map].map(([label, value]) => ({ label, value }));
    // 入力欄が見つからない画面（プレビュー等）は本文テキストで代用
    if (fields.length < 2) {
      const main = document.querySelector('main') || document.body;
      fields = [{ label: '原稿内容', value: main.innerText.trim().slice(0, 20000) }];
    }
    return fields;
  }

  function pick(fields, keys) {
    const f = fields.find(f => keys.some(k => f.label.includes(k)));
    return f ? f.value.split('\n')[0].trim() : '';
  }

  /* ---------- 画面 ---------- */
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;font:13px sans-serif;display:flex;flex-direction:column;gap:6px;align-items:flex-end';
  const btn = document.createElement('button');
  btn.textContent = '📄 原稿をPDFでDrive保存';
  btn.style.cssText = 'background:#2b5d4f;color:#fff;border:0;border-radius:8px;padding:10px 14px;cursor:pointer;box-shadow:0 2px 6px rgba(0,0,0,.25)';
  const msg = document.createElement('div');
  msg.style.cssText = 'background:#fff;border:1px solid #ccc;border-radius:8px;padding:8px 10px;max-width:300px;display:none;box-shadow:0 2px 6px rgba(0,0,0,.15)';
  box.append(msg, btn);

  btn.addEventListener('contextmenu', e => { e.preventDefault(); if (confirm('GASのURL・合言葉の設定を消しますか？')) resetSettings(); });

  function show(html) { msg.innerHTML = html; msg.style.display = 'block'; }

  btn.addEventListener('click', () => {
    const gasUrl = setting('gasUrl', 'GASのWebアプリURL（…/exec）を入れてください');
    if (!gasUrl) return;
    let token = GM_getValue('token', null);
    if (token === null) { token = (prompt('合言葉（GASのTOKENと同じもの。未設定なら空のままOK）') || '').trim(); GM_setValue('token', token); }

    const fields = collect();
    const job = prompt('職種名（フォルダ名・ファイル名に使います）', pick(fields, JOB_KEYS));
    if (job === null) return;
    const coKey = 'company_' + location.pathname.split('/').slice(0, 3).join('/');
    const company = prompt('社名（「御中」は不要）', pick(fields, CO_KEYS) || GM_getValue(coKey, ''));
    if (company === null) return;
    GM_setValue(coKey, company);

    btn.disabled = true; btn.textContent = '保存中…';
    show('PDFを作成しています（10秒ほど）');

    GM_xmlhttpRequest({
      method: 'POST',
      url: gasUrl,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      data: JSON.stringify({ token, media: MEDIA, company: company.trim(), jobTitle: job.trim(), url: location.href, fields }),
      onload: r => {
        btn.disabled = false; btn.textContent = '📄 原稿をPDFでDrive保存';
        let res; try { res = JSON.parse(r.responseText); } catch (e) { res = { ok: false, error: '応答を読めませんでした（GASのアクセス権が「全員」か確認）' }; }
        if (!res.ok) { show('⚠ 保存できませんでした<br>' + res.error); return; }
        const link = 'display:block;margin-top:6px;padding:8px 10px;border-radius:6px;text-align:center;text-decoration:none;font-weight:bold;';
        show(`✓ 保存しました<br><span style="font-size:12px">${res.fileName}</span>` +
          `<a href="${res.folderUrl}" target="_blank" rel="noopener" style="${link}background:#2b5d4f;color:#fff">📁 保存先フォルダを開く</a>` +
          `<a href="${res.fileUrl}" target="_blank" rel="noopener" style="${link}background:#fff;color:#2b5d4f;border:1px solid #2b5d4f">📄 PDFを開く</a>`);
      },
      onerror: () => { btn.disabled = false; btn.textContent = '📄 原稿をPDFでDrive保存'; show('⚠ GASに接続できませんでした'); }
    });
  });

  // 入力欄が多い画面（原稿編集・プレビュー）だけにボタンを出す
  function mount() {
    const n = document.querySelectorAll('textarea, input[type="text"], [contenteditable="true"]').length;
    if (n >= 3 || /job|jobs|posting|kyujin|preview|edit/i.test(location.pathname)) {
      if (!box.isConnected) document.body.appendChild(box);
    } else if (box.isConnected) box.remove();
  }
  setInterval(mount, 1500);
})();
