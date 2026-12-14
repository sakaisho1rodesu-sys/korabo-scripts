// ==UserScript==
// @name         求人原稿PDF保存
// @namespace    korabo
// @version      3.4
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
// @connect      cdn.arwrk.net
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

  /* ---------- 求人ボックス：掲載プレビューをそのままPDFにする ---------- */
  function inputAfter(labelText) {
    const lab = [...document.querySelectorAll('label,th,dt,h3,p,span,div')]
      .find(e => e.childElementCount === 0 && e.innerText && e.innerText.trim() === labelText);
    if (!lab) return '';
    const inp = [...document.querySelectorAll('input[type="text"],textarea')]
      .find(i => lab.compareDocumentPosition(i) & Node.DOCUMENT_POSITION_FOLLOWING);
    return inp ? inp.value.trim() : '';
  }

  function kbxPreviewForm() {
    return [...document.forms].find(f => /preview-pc/.test(f.action));
  }

  // 写真を縮小して data URL にする（PDFに埋め込むため）
  function gmBlob(url) {
    return new Promise((ok, ng) => GM_xmlhttpRequest({ method: 'GET', url, responseType: 'blob', onload: r => r.status < 300 ? ok(r.response) : ng(new Error('HTTP ' + r.status)), onerror: ng }));
  }
  async function toDataUrl(src) {
    const blob = new URL(src).origin === location.origin
      ? await (await fetch(src, { credentials: 'include' })).blob()
      : await gmBlob(src);
    const bmp = await createImageBitmap(blob);
    const w = Math.min(900, bmp.width), h = Math.round(bmp.height * w / bmp.width);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').drawImage(bmp, 0, 0, w, h);
    return { u: c.toDataURL('image/jpeg', 0.9), w, h };
  }

  // 求人ボックスの掲載プレビューを開き、タイトル・写真・特徴・各項目を読み取る
  async function kbxPreviewData(status) {
    const pf = kbxPreviewForm();
    const pbtn = document.querySelector('.p-preview__pc');
    if (!pf || !pbtn) return null;
    const ifr = document.createElement('iframe');
    ifr.name = 'korabo_pdf_' + Date.now();
    ifr.style.cssText = 'position:fixed;left:-12000px;top:0;width:1100px;height:800px;border:0';
    document.body.appendChild(ifr);
    const oldTarget = pf.target;
    const loaded = new Promise(r => { ifr.onload = r; });
    pf.target = ifr.name;
    pbtn.click();                       // 求人ボックス自身のプレビュー処理で、編集中の内容を送る
    await Promise.race([loaded, new Promise(r => setTimeout(r, 20000))]);
    pf.target = oldTarget;
    const d = ifr.contentDocument;
    if (!d || !d.querySelector('.p-detail_head_title')) { ifr.remove(); return null; }
    const txt = e => (e ? e.innerText || e.textContent : '').replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    const data = {
      title: txt(d.querySelector('.p-detail_head_title')),
      company: txt(d.querySelector('.p-detail_head_company')),
      tags: [...d.querySelectorAll('.p-detail_head_tag li')].map(txt).filter(Boolean),
      photos: [], sections: []
    };
    const seen = new Set();
    d.querySelectorAll('h2.p-detail_title, dt.p-detail_title, dt.p-detail_table_title').forEach(h => {
      const flex = h.closest('.p-detail_title_flex');
      const title = txt(flex || h).replace(/\s*\n\s*/g, ' ');
      if (!title || title === '特徴' || seen.has(title)) return;
      seen.add(title);
      let box;
      if (h.tagName === 'DT') box = h.nextElementSibling && h.nextElementSibling.tagName === 'DD' ? h.nextElementSibling : h.closest('dl');
      else if (flex) box = h.closest('section') || flex.parentElement;
      else box = h.nextElementSibling || h.parentElement;
      if (!box) return;
      const c = box.cloneNode(true);
      c.querySelectorAll('h3').forEach(x => { x.textContent = '\n【' + x.textContent.trim() + '】\n'; });
      c.querySelectorAll('.p-detail_title_flex, dt.p-detail_title, h2, button, [class*="more_btn"], [class*="popModal"]').forEach(x => x.remove());
      let body = txt(c);
      if (body.indexOf(title) === 0) body = body.slice(title.length).trim();
      if (body) data.sections.push({ title, body });
    });
    // 職場の雰囲気・仕事のスタイル・活かせる持ち味（目盛りのどこが選ばれているか）
    const moodNames = ['職場の雰囲気', '仕事のスタイル', '活かせる持ち味'];
    data.mood = [...d.querySelectorAll('ul.p-detail-mood_list')].map((u, i) => ({
      group: moodNames[i] || '',
      rows: [...u.querySelectorAll('li.p-detail-mood_list_in')].map(li => {
        const t = [...li.querySelectorAll('.p-detail-mood_text')].map(x => x.textContent.trim());
        const g = [...li.querySelectorAll('.p-detail-mood_graph_in')];
        return { l: t[0] || '', r: t[1] || '', n: g.length, pos: g.findIndex(x => x.classList.contains('is-active')) + 1 };
      }).filter(r => r.n && r.pos > 0)
    })).filter(m => m.rows.length);
    const srcs = [...new Set([...d.querySelectorAll('.p-detail_mainVisual_slider_item')].map(i => i.getAttribute('src')).filter(Boolean))];
    ifr.remove();
    for (let i = 0; i < srcs.length; i++) {
      status('写真を取り込んでいます（' + (i + 1) + '/' + srcs.length + '）');
      try { data.photos.push(await toDataUrl(new URL(srcs[i], location.origin).href)); } catch (e) { console.warn('[求人原稿PDF保存] 写真', e); }
    }
    return data;
  }

  /* ---------- Airwork：求人編集プレビューから読み取る ---------- */
  function awDoc() {
    const f = document.querySelector('iframe[src*="/api/templates/job_offers/"]');
    try { return f && f.contentDocument && f.contentDocument.querySelector('h1') ? f.contentDocument : null; } catch (e) { return null; }
  }
  function awJob(d) {
    const h = d && d.querySelector('h1');
    return h ? h.innerText.split(/[／/]/)[0].replace(/^【[^】]*】/, '').trim() : '';
  }
  function awCompany(d) {
    const dt = d && [...d.querySelectorAll('dt')].find(x => x.innerText.trim() === '会社名');
    return dt && dt.nextElementSibling ? dt.nextElementSibling.innerText.trim() : '';
  }
  async function awPreviewData(status) {
    const d = awDoc();
    if (!d) return null;
    const txt = e => (e ? e.innerText : '').replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    const list = e => e && e.children.length > 1 && [...e.children].every(c => !c.children.length || c.children.length < 3)
      ? [...e.children].map(txt).filter(Boolean).join('、') : txt(e);
    const data = { title: txt(d.querySelector('h1')), company: awCompany(d), tags: [], photos: [], sections: [] };
    let cur = null;
    d.querySelectorAll('h2.theme-color, h3.title, dt, .tag-group').forEach(h => { try {
      if (h.tagName === 'H2') {
        cur = { title: txt(h), items: [] }; data.sections.push(cur);
        // 見出し直下の、項目名のない本文（例：求める人材の「■必須条件…」）を拾う
        // 次の見出しまでの範囲を切り出す（入れ子でも平らな並びでも同じに扱える）
        const hs = [...d.querySelectorAll('h2.theme-color')];
        const nx = hs[hs.indexOf(h) + 1];
        const rg = d.createRange();
        rg.setStartAfter(h);
        if (nx) rg.setEndBefore(nx); else rg.setEndAfter(h.parentElement.lastChild);
        const k = d.createElement('div');
        k.appendChild(rg.cloneContents());
        k.querySelectorAll('h3.title').forEach(x => { if (x.nextElementSibling) x.nextElementSibling.remove(); });
        k.querySelectorAll('h2, dl, dt, dd, .tag-group, h3.title, a, button, img, script, style, iframe').forEach(x => x.remove());
        d.body.appendChild(k); k.style.cssText = 'position:absolute;left:-9999px;width:800px;white-space:pre-wrap';
        let free = txt(k);
        // 改行が取れなかったときは、【】＜＞の見出しと「・」の箇条で行を分ける
        if (free) free = free.replace(/\s*([【＜])/g, '\n\n$1').replace(/([】＞])\s*/g, '$1\n').replace(/\s+・/g, '\n・').replace(/\n{3,}/g, '\n\n').trim();
        k.remove();
        if (free) cur.items.push({ label: cur.title, body: free });
        return;
      }
      if (h.classList.contains('tag-group')) {      // 見出し直下のタグ（例：勤務時間「月平均残業時間20時間以内」）
        const prev = h.previousElementSibling;
        if (cur && prev && prev.querySelector && prev.querySelector('h2.theme-color')) {
          const t = [...h.children].map(txt).filter(Boolean).join('、');
          if (t) cur.items.push({ label: '', body: t, tags: [...h.children].map(txt).filter(Boolean) });
        }
        return;
      }
      const label = txt(h);
      const v = h.nextElementSibling;
      if (!v) return;
      if (label === '特徴' && v.classList.contains('tag-group')) { data.tags = [...v.children].map(txt).filter(Boolean); return; }
      // スキル・経験・資格などのタグ並びは「、」区切りの1行にする
      const leaves = [...v.querySelectorAll('*')].filter(e => !e.children.length && txt(e)).map(txt);
      const isTags = ['スキル', '経験', '資格', '職種'].includes(label) && v.querySelectorAll('br').length === 0;
      const body = isTags && leaves.length ? [...new Set(leaves)].join('、') : h.tagName === 'DT' ? txt(v) : list(v);
      if (!body) return;
      if (!cur) { cur = { title: '', items: [] }; data.sections.push(cur); }
      cur.items.push(isTags && leaves.length ? { label, body, tags: [...new Set(leaves)] } : { label, body });
    } catch (e) { console.warn('[求人原稿PDF保存] 項目', e); } });
    data.sections = data.sections.filter(s => s.items.length);
    // 上の読み取りで拾えなかった項目（例：求める人物像）を見出し名から補う
    const have = new Set(data.sections.flatMap(s => [s.title, ...s.items.map(i => i.label)]));
    ['求める人物像', '求める人材', '歓迎する人物像', 'こんな方を歓迎', '応募資格', '歓迎条件'].forEach(name => {
      if ([...have].some(h => h && h.includes(name))) return;
      const hits = [...d.querySelectorAll('h2,h3,h4,h5,dt,th,p,div,span')].filter(e => txt(e).replace(/\s/g, '') === name);
      const el = hits[hits.length - 1];
      if (!el) return;
      let n = el;
      while (n && n !== d.body && !(n.nextElementSibling && txt(n.nextElementSibling))) n = n.parentElement;
      const body = n && n !== d.body ? txt(n.nextElementSibling) : '';
      if (!body) return;
      data.sections.push({ title: name, items: [{ label: name, body }] });
      have.add(name);
    });
    // スライドの写真だけ（下に並ぶ小さなサムネイルは除く）。同じ写真は1回だけ
    const srcs = [...new Set([...d.querySelectorAll('.hooper-slide img')]
      .filter(i => /cdn\.arwrk\.net\/images/.test(i.src) && (i.naturalWidth || 999) >= 200)
      .map(i => i.src.split('?')[0]))];
    for (let i = 0; i < srcs.length; i++) {
      status('写真を取り込んでいます（' + (i + 1) + '/' + srcs.length + '）');
      try { data.photos.push(await toDataUrl(srcs[i])); } catch (e) { console.warn('[求人原稿PDF保存] 写真', e); }
    }
    return data;
  }

  /* ---------- 画面 ---------- */
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;font:13px sans-serif;display:flex;flex-direction:column;gap:6px;align-items:flex-end';
  const btn = document.createElement('button');
  btn.textContent = '📄 原稿をPDFでDrive保存';
  btn.style.cssText = 'background:#2b5d4f;color:#fff;border:0;border-radius:8px;padding:10px 14px;cursor:pointer;box-shadow:0 2px 6px rgba(0,0,0,.25)';
  const msg = document.createElement('div');
  msg.style.cssText = 'background:#fff;border:1px solid #ccc;border-radius:8px;padding:6px 8px;max-width:280px;display:none;box-shadow:0 2px 6px rgba(0,0,0,.15)';
  box.append(msg, btn);

  btn.addEventListener('contextmenu', e => { e.preventDefault(); if (confirm('GASのURL・合言葉の設定を消しますか？')) resetSettings(); });

  function show(html) { msg.innerHTML = html; msg.style.display = 'block'; }

  btn.addEventListener('click', async () => {
    const gasUrl = setting('gasUrl', 'GASのWebアプリURL（…/exec）を入れてください');
    if (!gasUrl) return;
    let token = GM_getValue('token', null);
    if (token === null) { token = (prompt('合言葉（GASのTOKENと同じもの。未設定なら空のままOK）') || '').trim(); GM_setValue('token', token); }

    const fields = collect();
    const isKbx = MEDIA === 'kyujinbox' && !!kbxPreviewForm();
    const aw = MEDIA === 'Airwork' ? awDoc() : null;
    if (MEDIA === 'Airwork' && !aw) { show('⚠ プレビューの原稿が読み込めていません。「求人内容」タブで原稿が表示されてから、もう一度押してください'); return; }
    const job = prompt('職種名（フォルダ名・ファイル名に使います）', (isKbx && inputAfter('求人タイトル（職種）')) || (aw && awJob(aw)) || pick(fields, JOB_KEYS));
    if (job === null) return;
    const coKey = 'company_' + location.pathname.split('/').slice(0, 3).join('/');
    const company = prompt('社名（「御中」は不要）', GM_getValue(coKey, '') || (isKbx && inputAfter('勤務先名')) || (aw && awCompany(aw)) || pick(fields, CO_KEYS));
    if (company === null) return;
    GM_setValue(coKey, company);

    btn.disabled = true; btn.textContent = '保存中…';
    show('PDFを作成しています（10〜30秒ほど）');
    let kbx = null;
    if (isKbx || aw) {
      try { kbx = isKbx ? await kbxPreviewData(t => show(t)) : await awPreviewData(t => show(t)); }
      catch (e) { console.error('[求人原稿PDF保存]', e); show('⚠ 読み取りエラー：' + e.message); await new Promise(r => setTimeout(r, 4000)); }
      show(kbx ? 'PDFを作成しています…' : 'プレビューを取り込めなかったため、項目一覧の形で保存します');
    }

    GM_xmlhttpRequest({
      method: 'POST',
      url: gasUrl,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      data: JSON.stringify({ token, media: MEDIA, company: company.trim(), jobTitle: job.trim(), url: location.href, fields, kbx }),
      timeout: 120000,
      onload: r => {
        btn.disabled = false; btn.textContent = '📄 原稿をPDFでDrive保存';
        let res; try { res = JSON.parse(r.responseText); } catch (e) { res = { ok: false, error: '応答を読めませんでした（GASのアクセス権が「全員」か確認）' }; }
        if (!res.ok) { show('⚠ 保存できませんでした<br>' + (res.error || res.message || ('HTTP ' + r.status + '：' + String(r.responseText).slice(0, 200)))); return; }
        const b = 'flex:1;padding:6px 4px;border-radius:6px;text-align:center;text-decoration:none;font-weight:bold;font-size:12px;cursor:pointer;white-space:nowrap;';
        show(`✓ 保存しました<br><span style="font-size:11px">${res.fileName}</span>` +
          `<div style="display:flex;gap:4px;margin-top:6px">` +
          `<a href="${res.folderUrl}" target="_blank" rel="noopener" style="${b}background:#2b5d4f;color:#fff">📁 フォルダ</a>` +
          `<a href="${res.fileUrl}" target="_blank" rel="noopener" style="${b}background:#fff;color:#2b5d4f;border:1px solid #2b5d4f">📄 PDF</a>` +
          `<a data-copy="1" style="${b}background:#fff;color:#2b5d4f;border:1px solid #2b5d4f">🔗 リンクコピー</a></div>`);
        const cp = msg.querySelector('[data-copy]');
        cp.addEventListener('click', () => {
          GM_setClipboard(res.folderUrl, 'text');
          cp.textContent = '✓ コピー済み';
          setTimeout(() => { cp.textContent = '🔗 リンクコピー'; }, 2000);
        });
      },
      ontimeout: () => { btn.disabled = false; btn.textContent = '📄 原稿をPDFでDrive保存'; show('⚠ GASの応答がありません（2分）'); },
      onerror: () => { btn.disabled = false; btn.textContent = '📄 原稿をPDFでDrive保存'; show('⚠ GASに接続できませんでした'); }
    });
  });

  // 入力欄が多い画面（原稿編集・プレビュー）だけにボタンを出す
  function mount() {
    // 求人ボックス・Airwork は原稿の編集画面だけに出す（一覧・レポート・応募者の画面には出さない）
    const path = location.pathname;
    const only = MEDIA === 'kyujinbox' ? /\/jobs\/edit\/[\w-]+/.test(path)
      : MEDIA === 'Airwork' ? /\/job_offers\/\d+\/(edit|edit_preview)/.test(path) : null;
    if (only === false) { if (box.isConnected) box.remove(); return; }
    if (only === true) { if (!box.isConnected) document.body.appendChild(box); return; }
    const n = document.querySelectorAll('textarea, input[type="text"], [contenteditable="true"]').length;
    if (n >= 3 || /job|jobs|posting|kyujin|preview|edit/i.test(location.pathname)) {
      if (!box.isConnected) document.body.appendChild(box);
    } else if (box.isConnected) box.remove();
  }
  setInterval(mount, 1500);
})();
