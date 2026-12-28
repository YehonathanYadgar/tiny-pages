/* Turns a file into { title, author, chapters: [{ title, blocks: [{ t, h }] }], cover } */
const Parse = (() => {
  const clean = s => s.replace(/[\u00ad\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const count = t => t.split(' ').length;
  const asset = p => new URL(p, document.baseURI).href;
  // Loads a library the first time a file needs it
  const script = p => new Promise((res, rej) => { const s = document.createElement('script'); s.src = asset(p); s.onload = res; s.onerror = () => { s.remove(); rej(fail('This file type needs the internet the first time. Connect and try again.')); }; document.head.append(s); });
  const xml = s => new DOMParser().parseFromString(s, 'application/xml');
  const html = s => new DOMParser().parseFromString(s, 'text/html');
  const fail = msg => Object.assign(new Error(msg), { friendly: true });

  const BLOCK = new Set('address article aside blockquote body caption center dd details div dl dt figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main ol p pre section table tbody td th tr ul title subtitle v stanza epigraph text-author pagebreak'.split(' '));
  const SKIP = new Set('script style nav svg math img video audio noscript template rt rp button select textarea binary head iframe'.split(' '));

  // Walks a document and emits blocks. onId is told about every id, so a contents entry can start a chapter.
  function walk(root, emit, onId) {
    let buf = '';
    const flush = (h = 0) => {
      for (const part of buf.split(/\u2028\s*\u2028+/)) {
        const t = clean(part.replace(/\u2028/g, ' '));
        if (/[\p{L}\p{N}]/u.test(t)) emit({ t, h });
      }
      buf = '';
    };
    const visit = (n, h) => {
      if (n.nodeType === 3 || n.nodeType === 4) { buf += n.data; return; }
      if (n.nodeType !== 1) return;
      const tag = n.localName.toLowerCase().replace(/^.*:/, '');
      const id = n.getAttribute('id') || (tag === 'a' && n.getAttribute('name'));
      if (id && onId) onId(id, () => flush(h));
      if (SKIP.has(tag) || n.hasAttribute('hidden')) return;
      if (tag === 'br') { buf += '\u2028'; return; }
      if (/noteref/.test(n.getAttribute('epub:type') || '') || (tag === 'sup' && /^[\s\[\]()*†‡\d]*$/.test(n.textContent))) return;
      const level = /^h[1-6]$/.test(tag) ? +tag[1] : tag === 'title' ? 1 : h;
      if (BLOCK.has(tag)) {
        flush(h);
        for (const c of n.childNodes) visit(c, level);
        flush(level);
      } else for (const c of n.childNodes) visit(c, h);
    };
    visit(root, 0);
    flush();
  }

  // Uses the highest heading level that appears at least twice as the chapter break.
  function chaptersFromBlocks(blocks) {
    const seen = {};
    blocks.forEach(b => { if (b.h) seen[b.h] = (seen[b.h] || 0) + 1; });
    const levels = Object.keys(seen).map(Number).sort((a, b) => a - b);
    const cut = levels.find(l => seen[l] > 1) || levels[0] || 0;
    const out = [{ title: '', blocks: [] }];
    for (const b of blocks) {
      if (b.h && b.h <= cut) out.push({ title: b.t, blocks: [] });
      out.at(-1).blocks.push(b);
    }
    return out;
  }

  function tidy(chapters) {
    const out = [];
    let carry = [];
    for (const c of chapters) {
      if (!c.blocks.length) continue;
      const blocks = [...carry, ...c.blocks];
      // A part title on its own page joins the chapter after it.
      if (c.blocks.every(b => b.h) && c !== chapters.at(-1)) { carry = blocks; continue; }
      carry = [];
      out.push({ title: c.title, blocks });
    }
    if (carry.length) out.push({ title: carry[0].t, blocks: carry });
    const words = out.reduce((n, c) => n + c.blocks.reduce((m, b) => m + count(b.t), 0), 0);
    if (out.length > 2 || words < 5000) return out;
    // No real chapters: make parts of about 2,000 words, so there is always an end in sight.
    const parts = [{ blocks: [] }];
    let n = 0;
    for (const b of out.flatMap(c => c.blocks)) {
      if (n > 2000) { parts.push({ blocks: [] }); n = 0; }
      parts.at(-1).blocks.push(b); n += count(b.t);
    }
    return parts.map((p, i) => ({ title: '', part: i + 1, blocks: p.blocks }));
  }

  async function epub(file) {
    if (!window.JSZip) await script('vendor/jszip.min.js');
    let zip;
    try { zip = await JSZip.loadAsync(file); } catch { throw fail('This EPUB is damaged and could not be opened.'); }
    const read = p => { const f = zip.file(p); return f ? f.async('string') : null; };
    const enc = await read('META-INF/encryption.xml');
    if (enc && [...xml(enc).getElementsByTagNameNS('*', 'EncryptionMethod')].some(m => !/obfuscation|RC$/i.test(m.getAttribute('Algorithm') || '')))
      throw fail('This EPUB is copy-protected (DRM), so only its own store’s app can open it.');
    const box = await read('META-INF/container.xml');
    if (!box) throw fail('This does not look like a complete EPUB.');
    const opfPath = xml(box).getElementsByTagNameNS('*', 'rootfile')[0]?.getAttribute('full-path');
    const opf = xml(await read(opfPath) || '');
    const resolve = (href, from) => {
      const parts = (from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '').split('/').slice(0, -1);
      let h = href; try { h = decodeURIComponent(href); } catch {}
      for (const s of h.split('/')) s === '..' ? parts.pop() : s !== '.' && s && parts.push(s);
      return parts.join('/');
    };
    const el = (d, n) => [...d.getElementsByTagNameNS('*', n)];
    const items = {};
    el(opf, 'item').forEach(i => items[i.getAttribute('id')] = { path: resolve(i.getAttribute('href') || '', opfPath), type: i.getAttribute('media-type') || '', props: i.getAttribute('properties') || '' });

    const toc = {};
    const add = (href, title, base) => {
      const [p, frag = ''] = href.split('#');
      const path = p ? resolve(p, base) : base;
      if (clean(title)) (toc[path] ||= {})[frag] ??= clean(title);
    };
    const nav = Object.values(items).find(i => /\bnav\b/.test(i.props));
    const ncx = items[el(opf, 'spine')[0]?.getAttribute('toc')] || Object.values(items).find(i => /ncx/.test(i.type));
    if (nav) {
      const d = html(await read(nav.path) || '');
      const n = [...d.querySelectorAll('nav')].find(x => x.getAttribute('epub:type') === 'toc') || d.querySelector('nav');
      n?.querySelectorAll('a[href]').forEach(a => add(a.getAttribute('href'), a.textContent, nav.path));
    }
    if (!Object.keys(toc).length && ncx) {
      for (const p of el(xml(await read(ncx.path) || ''), 'navPoint'))
        add(el(p, 'content')[0]?.getAttribute('src') || '', el(p, 'text')[0]?.textContent || '', ncx.path);
    }

    const chapters = [{ title: '', blocks: [] }];
    for (const ref of el(opf, 'itemref')) {
      const item = items[ref.getAttribute('idref')];
      if (!item || item === nav) continue;
      const src = await read(item.path);
      if (!src) continue;
      let d = xml(src);
      if (d.getElementsByTagName('parsererror').length) d = html(src);
      const body = el(d, 'body')[0];
      if (!body) continue;
      const marks = toc[item.path] || {};
      if (marks['']) chapters.push({ title: marks[''], blocks: [] });
      walk(body, b => chapters.at(-1).blocks.push(b), (id, flush) => {
        if (id && marks[id]) { flush(); chapters.push({ title: marks[id], blocks: [] }); }
      });
    }
    const flat = chapters.flatMap(c => c.blocks);
    const coverId = el(opf, 'meta').find(m => m.getAttribute('name') === 'cover')?.getAttribute('content');
    const ci = Object.values(items).find(i => /cover-image/.test(i.props)) || items[coverId];
    const cover = ci && /image/.test(ci.type) && zip.file(ci.path) ? new Blob([await zip.file(ci.path).async('arraybuffer')], { type: ci.type }) : null;
    return {
      title: clean(el(opf, 'title')[0]?.textContent || ''), author: clean(el(opf, 'creator')[0]?.textContent || ''),
      chapters: chapters.length > 2 ? chapters : chaptersFromBlocks(flat), cover,
    };
  }

  async function kindle(file) {
    const { isMOBI, MOBI } = await import(asset('vendor/mobi.js'));
    if (!await isMOBI(file)) throw fail('This Kindle file type is not supported. Try the EPUB, AZW3 or MOBI version.');
    const { unzlibSync } = await import(asset('vendor/fflate.js'));
    let book;
    try { book = await new MOBI({ unzlib: unzlibSync }).open(file); }
    catch (e) { throw fail(/encrypt|drm/i.test(e.message) ? 'This Kindle book is copy-protected (DRM), so only the Kindle app can open it.' : 'This Kindle book could not be read. Try the EPUB version.'); }
    const blocks = [];
    for (const s of book.sections) {
      if (s.linear === 'no') continue;
      const d = await s.createDocument();
      walk(d.body || d.documentElement, b => blocks.push(b));
    }
    const m = book.metadata || {};
    const name = a => typeof a === 'string' ? a : a?.name || '';
    // Kindle files often drop heading tags, so contents titles mark the chapters.
    const titles = new Set();
    (function rec(l) { (l || []).forEach(i => { titles.add(clean(i.label || '').toLowerCase()); rec(i.subitems); }); })(book.toc);
    blocks.forEach(b => { if (!b.h && b.t.length < 90 && titles.has(b.t.toLowerCase())) b.h = 1; });
    let cover = null; try { cover = await book.getCover(); } catch {}
    return { title: name(m.title), author: [m.author].flat().map(name).filter(Boolean).join(', '), chapters: chaptersFromBlocks(blocks), cover };
  }

  const HEAD = /^(chapter|part|book|prologue|epilogue|introduction|preface|פרק|חלק|הקדמה|מבוא|אפילוג)([\s:.\-–]|$)/i;

  function fromText(s) {
    const g = s.match(/\*\*\* ?START OF[^\n]*\n([\s\S]*?)\*\*\* ?END OF/);
    if (g) s = g[1];
    s = s.replace(/\r\n?/g, '\n');
    const spaced = (s.match(/\n\s*\n/g) || []).length > 2 || s.length < 1500;
    return s.split(spaced ? /\n\s*\n/ : /\n/).map(clean).filter(t => /[\p{L}\p{N}]/u.test(t))
      .map(t => ({ t, h: t.length < 80 && HEAD.test(t) && !/[,;]$/.test(t) ? 1 : 0 }));
  }

  function fromMarkdown(s) {
    const inline = t => clean(t.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/(\*\*|__|~~|`)/g, '').replace(/(^|\W)[*_](\S[^*_]*)[*_](?=\W|$)/g, '$1$2').replace(/<[^>]+>/g, ''));
    const out = []; let buf = [];
    const flush = () => { const t = inline(buf.join(' ')); if (/[\p{L}\p{N}]/u.test(t)) out.push({ t, h: 0 }); buf = []; };
    for (const line of s.replace(/^---\n[\s\S]*?\n---\n/, '').replace(/\r\n?/g, '\n').split('\n')) {
      const h = line.match(/^(#{1,6})\s+(.*?)#*$/);
      if (h) { flush(); const t = inline(h[2]); if (t) out.push({ t, h: h[1].length }); }
      else if (!line.trim() || /^\s*(```|---+|\*\*\*+|\|[\s:|-]+\|)\s*$/.test(line)) flush();
      else if (/^\s*([-*+]|\d+[.)])\s/.test(line)) { flush(); buf.push(line.replace(/^\s*[-*+]\s/, '')); }
      else buf.push(line.replace(/^\s*>\s?/, ''));
    }
    flush();
    return out;
  }

  function fromHtml(s) {
    const d = html(s), blocks = [];
    const arts = d.querySelectorAll('article');
    walk(arts.length === 1 ? arts[0] : d.querySelector('main') || d.body, b => blocks.push(b));
    return { title: clean(d.title || ''), chapters: chaptersFromBlocks(blocks) };
  }

  function fb2(s) {
    const d = xml(s), blocks = [];
    const el = n => d.getElementsByTagNameNS('*', n);
    const body = el('body')[0];
    if (!body) throw fail('This FB2 file could not be read.');
    walk(body, b => blocks.push(b));
    const a = el('author')[0];
    return { title: clean(el('book-title')[0]?.textContent || ''), author: a ? clean([...a.children].slice(0, 3).map(x => x.textContent).join(' ')) : '', chapters: chaptersFromBlocks(blocks) };
  }

  async function decode(file) {
    const b = new Uint8Array(await file.arrayBuffer());
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch {}
    let heb = 0, high = 0;
    for (const x of b) { if (x > 127) high++; if (x >= 0xe0 && x <= 0xfa) heb++; }
    return new TextDecoder(heb > high * .7 && heb > b.length * .3 ? 'windows-1255' : 'windows-1252').decode(b);
  }

  const RTL = /[\u0590-\u08ff]/;
  async function pdf(file, progress) {
    const lib = await import(asset('vendor/pdf.min.mjs'));
    lib.GlobalWorkerOptions.workerSrc = asset('vendor/pdf.worker.min.mjs');
    const task = lib.getDocument({ data: await file.arrayBuffer() });
    let doc;
    try { doc = await task.promise; }
    catch (e) { throw fail(e?.name === 'PasswordException' ? 'This PDF needs a password. Save a copy without one and add that.' : 'This PDF could not be read.'); }
    const pages = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const { items } = await page.getTextContent();
      const lines = []; let L = null;
      for (const i of items) {
        if (!('str' in i)) continue;
        if (i.str.trim() && Math.abs(i.transform[1]) < Math.abs(i.transform[0]) + .01) {
          const x = i.transform[4], y = i.transform[5], size = i.height || Math.abs(i.transform[3]);
          if (!L || Math.abs(y - L.y) > Math.max(size, L.size) * .5) lines.push(L = { y, size, bits: [] });
          L.size = Math.max(L.size, size);
          L.bits.push({ x, w: i.width, s: i.str });
        } else if (i.str && L) L.bits.push({ x: i.transform[4], w: 0, s: ' ' });
        if (i.hasEOL) L = null;
      }
      for (const l of lines) {
        const real = l.bits.filter(b => b.s.trim());
        l.rtl = RTL.test(real.map(b => b.s).join(''));
        if (l.rtl) l.bits = real.sort((a, b) => (b.x + b.w) - (a.x + a.w));
        l.t = '';
        l.bits.forEach((b, n) => {
          const q = l.bits[n - 1];
          const gap = q && b.w ? (l.rtl ? q.x - (b.x + b.w) : b.x - (q.x + q.w)) : 0;
          l.t += (gap > l.size * .15 ? ' ' : '') + b.s;
        });
        l.t = clean(l.t);
        l.x0 = Math.min(...real.map(b => b.x)); l.x1 = Math.max(...real.map(b => b.x + b.w));
      }
      pages.push(lines.filter(l => l.t));
      progress?.(p / doc.numPages);
      page.cleanup();
    }
    const meta = await doc.getMetadata().catch(() => null);
    task.destroy();
    if (pages.reduce((n, p) => n + p.reduce((m, l) => m + l.t.length, 0), 0) < pages.length * 15)
      throw fail('This PDF is made of scanned pictures, so there is no text to read. Look for an EPUB or a text PDF.');

    // Running headers, footers and page numbers
    const norm = l => l.t.replace(/\d+/g, '#').toLowerCase() + '@' + Math.round(l.y / 4), seen = {};
    const edges = p => { const s = [...p].sort((a, b) => b.y - a.y); return new Set([s[0], s.at(-1)]); };
    pages.forEach(p => edges(p).forEach(l => l && (seen[norm(l)] = (seen[norm(l)] || 0) + 1)));
    const body = pages.map(p => { const e = edges(p); return p.filter(l => !(e.has(l) && (/^[\s\-–|]*(page )?[\divxlc]+[\s\-–|]*$/i.test(l.t) || seen[norm(l)] > 2))); });

    const mid = a => a.sort((x, y) => x - y)[a.length >> 1] || 0;
    const all = body.flat();
    const size = mid(all.flatMap(l => Array(Math.ceil(l.t.length / 20)).fill(l.size)));
    const gaps = []; body.forEach(p => p.forEach((l, i) => { const g = i && p[i - 1].y - l.y; if (g > 0) gaps.push(g); }));
    const gap = mid(gaps) || size * 1.3;
    const width = mid(all.map(l => l.x1 - l.x0).filter(w => w > size * 8)) || 300;
    const blocks = []; let cur = null, prev = null;
    body.forEach(p => p.forEach((l, i) => {
      const big = l.size > size * 1.18 && l.t.length < 110 || (l.t.length < 60 && HEAD.test(l.t) && !/[,;]$/.test(l.t));
      let fresh = !cur || !!cur.h !== big;
      if (!fresh && big) fresh = i === 0 || Math.abs(prev.size - l.size) > 1 || prev.y - l.y > l.size * 2.2;
      else if (!fresh) {
        const indent = l.rtl ? prev.x1 - l.x1 : l.x0 - prev.x0;
        const short = l.rtl ? prev.x0 - (prev.x1 - width) > width * .12 : prev.x1 < prev.x0 + width * .88;
        const ended = /[.!?:…"”'’״)]$/.test(prev.t);
        fresh = (i > 0 && prev.y - l.y > gap * 1.45) || (ended && (short || (indent > size * .7 && indent < size * 6)));
      }
      if (fresh) blocks.push(cur = { t: l.t, h: big ? 1 : 0 });
      else cur.t = /\p{Ll}-$/u.test(cur.t) && /^\p{Ll}/u.test(l.t) ? cur.t.slice(0, -1) + l.t : cur.t + ' ' + l.t;
      prev = l;
    }));
    const info = meta?.info || {};
    const good = t => t && !/untitled|\.(docx?|indd|qxd|pdf)$|^microsoft word/i.test(t);
    return { title: good(info.Title) ? clean(info.Title) : '', author: clean(info.Author || ''), chapters: chaptersFromBlocks(blocks) };
  }

  async function file(f, progress) {
    const ext = (f.name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
    let b;
    if (ext === 'epub') b = await epub(f);
    else if (/^(mobi|azw3?|prc)$/.test(ext)) b = await kindle(f);
    else if (ext === 'pdf') b = await pdf(f, progress);
    else if (ext === 'docx') {
      if (!window.mammoth) await script('vendor/mammoth.browser.min.js');
      const r = await mammoth.convertToHtml({ arrayBuffer: await f.arrayBuffer() }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) });
      b = fromHtml(r.value);
    }
    else if (/^x?html?$/.test(ext)) b = fromHtml(await decode(f));
    else if (ext === 'fb2') b = fb2(await decode(f));
    else if (/^(md|markdown)$/.test(ext)) b = { chapters: chaptersFromBlocks(fromMarkdown(await decode(f))) };
    else if (/^(txt|text)$/.test(ext) || /^text\//.test(f.type)) b = { chapters: chaptersFromBlocks(fromText(await decode(f))) };
    else throw fail('.' + (ext || '?') + ' files are not supported. Use EPUB, MOBI, AZW3, PDF, DOCX, TXT, MD, HTML or FB2.');
    return finish(b, f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' '));
  }

  function finish(b, fallback) {
    const chapters = tidy(b.chapters);
    if (!chapters.length) throw fail('No readable text was found in this file.');
    return { title: b.title || fallback, author: b.author || '', chapters, cover: b.cover || null };
  }
  const text = (s, title) => finish({ chapters: chaptersFromBlocks(fromText(s)) }, title);
  return { file, text };
})();
