(function () {
  const $ = s => document.querySelector(s);
  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const utf8 = new TextEncoder();
  const store = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };

  const files = [...document.querySelectorAll('section[data-file]')].map(el => {
    const lines = [...el.querySelectorAll('.listing > *')];
    return { el, name: el.dataset.file, lines, bytes: lines.reduce((n, l) => n + utf8.encode(l.textContent).length + 1, 0) };
  });
  const lines = files.flatMap(f => f.lines);
  const catalog = [...document.querySelectorAll('.catalog > *')];
  const textFiles = new Map(catalog.filter(a => a.tagName === 'A' && !a.getAttribute('href').startsWith('#')).map(a => [a.lastChild.textContent.trim().toUpperCase(), { href: a.href, external: a.target === '_blank' }]));
  const findFile = name => files.find(f => f.name === name.trim().toUpperCase() || f.el.id === name.trim().toLowerCase());

  /* ---------- scrolling ---------- */
  const led = $('#led');
  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  let frame = 0;
  function stop() { if (frame) { cancelAnimationFrame(frame); frame = 0; led.classList.remove('on'); } }
  ['wheel', 'touchstart', 'pointerdown'].forEach(t => addEventListener(t, stop, { passive: true }));
  const limit = () => Math.max(0, root.scrollHeight - innerHeight);
  function glide(to, done) {
    stop();
    to = Math.max(0, Math.min(limit(), to));
    const from = scrollY, dist = Math.abs(to - from);
    if (reduced.matches || dist < 2) { scrollTo({ top: to, behavior: 'instant' }); if (done) done(); return; }
    const ms = Math.min(1300, 600 + dist * .4);
    let t0 = null;
    led.classList.add('on');
    frame = requestAnimationFrame(function step(now) {
      if (t0 === null) t0 = now;
      const t = Math.min(1, (now - t0) / ms);
      scrollTo({ top: from + (to - from) * ease(t), behavior: 'instant' });
      if (t < 1) frame = requestAnimationFrame(step);
      else { frame = 0; led.classList.remove('on'); if (done) done(); }
    });
  }
  const topOf = el => scrollY + el.getBoundingClientRect().top - (files[0].el.contains(el) && el === files[0].el ? 999 : 64);
  function openFile(f, push) {
    if (push !== false) history.pushState(null, '', f === files[0] ? location.pathname : '#' + f.el.id);
    const y = Math.max(0, Math.min(limit(), f === files[0] ? 0 : topOf(f.el)));
    opened = { file: f, y };
    glide(y, () => {
      queue();
      const h = f.el.querySelector('h2');
      if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
    });
    say(`"${f.name}" [readonly] ${f.lines.length}L, ${f.bytes}B`);
  }
  function goLine(n) {
    const i = Math.max(0, Math.min(lines.length - 1, Math.ceil(n / 10) - 1));
    glide(scrollY + lines[i].getBoundingClientRect().top - 64);
  }

  /* ---------- status line ---------- */
  const msg = $('#msg'), slFile = $('#sl-file'), slPos = $('#sl-pos'), slPct = $('#sl-pct');
  function say(text, error) { msg.textContent = text || ' '; msg.classList.toggle('err', !!error); }
  let current = files[0], opened = null, queued = false;
  function status() {
    queued = false;
    const max = limit();
    const end = max - scrollY < 2 && max > 0;
    // A file stays open until the reader scrolls away, also when it cannot reach the top of the screen.
    if (opened && !frame && Math.abs(scrollY - opened.y) > 2) opened = null;
    current = opened ? opened.file : end ? files[files.length - 1] : files.filter(f => f.el.getBoundingClientRect().top < 140).pop() || files[0];
    let i = opened ? lines.indexOf(opened.file.lines[0]) : lines.findIndex(l => l.getBoundingClientRect().bottom > 60);
    if (i < 0) i = lines.length - 1;
    slFile.textContent = current.name + ' [RO]';
    slPos.textContent = `${(i + 1) * 10},1`;
    slPct.textContent = max < 2 ? 'All' : scrollY < 2 ? 'Top' : end ? 'Bot' : Math.round(scrollY / max * 100) + '%';
  }
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(status); } };
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue);

  /* ---------- colors ---------- */
  const inverse = $('#inverse');
  function setBg(v) { root.dataset.bg = v; store('retro-bg', v); inverse.setAttribute('aria-pressed', v === 'light'); }
  setBg(root.dataset.bg || 'dark');
  inverse.addEventListener('click', () => setBg(root.dataset.bg === 'light' ? 'dark' : 'light'));

  /* ---------- the picture ---------- */
  const pic = $('#pic'), picFile = $('#pic-file');
  function setPic(on) { pic.classList.toggle('on', on); picFile.setAttribute('aria-pressed', on); }
  const togglePic = () => setPic(!pic.classList.contains('on'));
  picFile.addEventListener('click', () => {
    togglePic();
    if (getComputedStyle($('.hero')).gridTemplateColumns.split(' ').length === 1) glide(topOf(pic));
  });
  pic.addEventListener('click', togglePic);

  // Uncover the picture in the order that a BLOAD fills $2000-$3FFF: 8192 bytes, 7 dots each.
  function bload(ms, done) {
    const c = pic.querySelector('canvas'), g = c.getContext('2d');
    g.fillStyle = getComputedStyle(root).getPropertyValue('--dot-ground').trim().startsWith('var') ? '#07130c' : getComputedStyle(pic).backgroundColor;
    g.fillRect(0, 0, 140, 192);
    c.hidden = false;
    const row = new Int16Array(8192).fill(-1), col = new Int16Array(8192);
    for (let y = 0; y < 192; y++) for (let x = 0; x < 40; x++) {
      const a = (y & 7) * 0x400 + ((y >> 3) & 7) * 0x80 + (y >> 6) * 0x28 + x;
      row[a] = y; col[a] = x;
    }
    let a = 0, t0 = null, id = 0;
    const finish = () => { cancelAnimationFrame(id); c.hidden = true; if (done) { const d = done; done = null; d(); } };
    id = requestAnimationFrame(function step(now) {
      if (t0 === null) t0 = now;
      const to = Math.min(8192, Math.round((now - t0) / ms * 8192));
      for (; a < to; a++) if (row[a] >= 0 && col[a] >= 20) g.clearRect((col[a] - 20) * 7, row[a], 7, 1);
      if (a < 8192) id = requestAnimationFrame(step); else finish();
    });
    return finish;
  }

  /* ---------- boot ---------- */
  function boot() {
    const cmd = $('#boot-cmd'), rows = [...$('.screen-text').children].filter(e => !e.matches('.catalog')), [h1, echo, volume, ready] = rows;
    const timers = [];
    const at = (ms, f) => timers.push(setTimeout(f, ms));
    const show = e => e.classList.add('shown');
    root.classList.add('booting'); led.classList.add('on');
    [...rows, ...catalog].forEach(e => e.classList.remove('shown'));
    cmd.textContent = ''; show(h1);
    let endPic = bload(900);
    const inputs = ['keydown', 'pointerdown', 'wheel', 'touchstart'];
    function end() {
      timers.forEach(clearTimeout); cmd.textContent = 'CATALOG'; endPic();
      root.classList.remove('booting'); led.classList.remove('on');
      inputs.forEach(t => removeEventListener(t, end, true));
    }
    inputs.forEach(t => addEventListener(t, end, { capture: true, passive: true }));
    at(120, () => show(echo));
    [...'CATALOG'].forEach((ch, i) => at(160 + i * 40, () => { cmd.textContent += ch; }));
    at(520, () => show(volume));
    catalog.forEach((e, i) => at(560 + i * 32, () => show(e)));
    at(960, end);
    try { sessionStorage.setItem('retro-booted', '1'); } catch (e) {}
  }
  if (root.classList.contains('booting')) boot();

  /* ---------- search ---------- */
  let hits = [], hit = -1;
  function clearSearch() { if (window.CSS && CSS.highlights) { CSS.highlights.delete('search'); CSS.highlights.delete('current'); } }
  function search(q) {
    hits = []; hit = -1; clearSearch();
    const walk = document.createTreeWalker($('main'), NodeFilter.SHOW_TEXT, {
      acceptNode: n => n.parentElement.closest('[aria-hidden="true"], #prompt, nav') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    const needle = q.toLowerCase();
    while (walk.nextNode()) {
      const t = walk.currentNode.data.toLowerCase();
      for (let i = t.indexOf(needle); i >= 0; i = t.indexOf(needle, i + needle.length)) {
        const r = document.createRange(); r.setStart(walk.currentNode, i); r.setEnd(walk.currentNode, i + needle.length); hits.push(r);
      }
    }
    if (!hits.length) { say(`E486: Pattern not found: ${q}`, true); return; }
    if (window.Highlight && CSS.highlights) CSS.highlights.set('search', new Highlight(...hits));
    hit = hits.findIndex(r => r.getBoundingClientRect().top > 60) - 1;
    if (hit < -1) hit = hits.length - 1;
    step(1, q);
  }
  let pattern = '';
  function step(dir) {
    if (!hits.length) { say(pattern ? `E486: Pattern not found: ${pattern}` : 'E35: No previous regular expression', true); return; }
    const next = hit + dir, wrapped = next >= hits.length || next < 0;
    hit = (next + hits.length) % hits.length;
    if (window.Highlight && CSS.highlights) CSS.highlights.set('current', new Highlight(hits[hit]));
    glide(scrollY + hits[hit].getBoundingClientRect().top - innerHeight * .35);
    if (wrapped && hits.length > 1) say(dir > 0 ? 'search hit BOTTOM, continuing at TOP' : 'search hit TOP, continuing at BOTTOM', true);
    else say(`/${pattern}`.padEnd(24) + `[${hit + 1}/${hits.length}]`);
  }

  /* ---------- power off: open the normal version ---------- */
  const off = $('#off');
  function powerOff() {
    if (reduced.matches) { location.href = '/classic/'; return; }
    stop(); off.hidden = false; led.classList.remove('on');
    setTimeout(() => { location.href = '/classic/'; }, 720);
  }
  addEventListener('pageshow', () => { off.hidden = true; }); // the browser's Back button can restore this page

  /* ---------- vim command line ---------- */
  const help = $('#help'), exField = $('#ex-field'), exIn = $('#ex-in'), exPrefix = $('#ex-prefix');
  function setHelp(on) { help.hidden = !on; if (on) { help.querySelector('.help-body').focus(); say('"help.txt" [readonly]'); } else say(''); }
  $('#help-close').addEventListener('click', () => setHelp(false));
  function openEx(prefix) { exPrefix.textContent = prefix; exIn.value = ''; msg.hidden = true; exField.hidden = false; exIn.focus({ preventScroll: true }); }
  function closeEx() { if (exField.hidden) return; exField.hidden = true; msg.hidden = false; exIn.blur(); }
  msg.addEventListener('click', () => { if (/:help/.test(msg.textContent)) setHelp(true); else openEx(':'); });
  exIn.addEventListener('blur', closeEx);
  exIn.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); say(''); closeEx(); }
    if (e.key === 'Backspace' && !exIn.value) { e.preventDefault(); say(''); closeEx(); }
  });
  $('#ex').addEventListener('submit', e => {
    e.preventDefault();
    const text = exIn.value, slash = exPrefix.textContent === '/';
    say((slash ? '/' : ':') + text); closeEx();
    if (slash) { if (text) pattern = text; if (pattern) search(pattern); else say('E35: No previous regular expression', true); }
    else ex(text.trim());
  });
  const schemes = ['green', 'amber', 'white'];
  function ex(cmd) {
    if (!cmd) { say(''); return; }
    if (/^\d+$/.test(cmd)) return goLine(+cmd);
    if (cmd === '$') return glide(limit());
    if (/^!\s*(sudo\s+)?(shutdown|poweroff|halt)\b/.test(cmd)) return powerOff();
    const [, word, bang, rest] = cmd.match(/^([a-z]*)(!?)\s*(.*)$/i) || [];
    const is = (full, min) => word.length >= min && full.startsWith(word);
    if (!word) return say(`E492: Not an editor command: ${cmd}`, true);
    if (is('help', 1)) return setHelp(true);
    if (is('quit', 1) || word === 'qa' || word === 'qall') { if (!help.hidden && word[1] !== 'a') return setHelp(false); return powerOff(); }
    if (word === 'wq' || is('write', 1) || is('xit', 1) && word === 'x') {
      if (word === 'x') return powerOff();
      return bang ? say('E212: Can\'t open file for writing', true) : say('E45: \'readonly\' option is set (add ! to override)', true);
    }
    if (is('edit', 1)) {
      if (!rest) return openFile(current);
      if (rest === '.') return openFile(files[0]);
      const f = findFile(rest); if (f) return openFile(f);
      const tf = textFiles.get(rest.toUpperCase()); if (tf) { if (tf.external) window.open(tf.href, '_blank', 'noopener'); else location.href = tf.href; return; }
      return say(`"${rest}" [New]`);
    }
    if (is('Explore', 2) || word === 'ls') return openFile(files[0]);
    if (is('nohlsearch', 3)) { clearSearch(); return say(''); }
    if (is('colorscheme', 4)) {
      if (!rest) return say(root.dataset.colors || 'green');
      if (!schemes.includes(rest)) return say(`E185: Cannot find color scheme '${rest}'`, true);
      root.dataset.colors = rest; store('retro-colors', rest); setBg('dark'); return;
    }
    if (is('set', 2)) {
      const m = rest.match(/^(?:bg|background)=(\w+)$/);
      if (m) return /^(dark|light)$/.test(m[1]) ? setBg(m[1]) : say(`E474: Invalid argument: ${rest}`, true);
      if (/^(no)?(nu|number)$/.test(rest)) { root.classList.toggle('nonu', rest.startsWith('no') ); return; }
      return rest ? say(`E518: Unknown option: ${rest}`, true) : say(`  background=${root.dataset.bg}  readonly`);
    }
    say(`E492: Not an editor command: ${cmd}`, true);
  }

  /* ---------- vim normal mode ---------- */
  let count = '', pending = '';
  addEventListener('keydown', e => {
    const altGr = e.getModifierState('AltGraph'); // some layouts need it for [ and ]
    if ((e.ctrlKey || e.altKey) && !altGr || e.metaKey || e.isComposing || e.target.matches('input')) return;
    const k = e.key, onControl = e.target.closest('a, button');
    if (k === 'F1') { e.preventDefault(); return setHelp(true); }
    if (k === 'Escape') { count = pending = ''; if (!help.hidden) setHelp(false); return; }
    if (k.length !== 1 || k === ' ' || (k === 'Enter' && onControl)) return;
    if (/[1-9]/.test(k) || (k === '0' && count)) { count += k; pending = ''; return; }
    const n = +count || 1, had = count !== '', combo = pending + k;
    const use = f => { e.preventDefault(); count = pending = ''; f(); };
    const at = files.indexOf(current);
    if (combo === 'gg') return use(() => had ? goLine(n) : glide(0));
    if (combo === ']]') return use(() => openFile(files[Math.min(files.length - 1, at + n)]));
    if (combo === '[[') return use(() => openFile(files[Math.max(0, at - n)]));
    if (combo === 'ZZ' || combo === 'ZQ') return use(powerOff);
    if ('g][Z'.includes(k)) { pending = k; return; }
    pending = '';
    if (k === 'j' || k === 'k') return use(() => { stop(); scrollBy({ top: (k === 'j' ? 1 : -1) * n * 28, behavior: 'instant' }); });
    if (k === 'G') return use(() => had ? goLine(n) : glide(limit()));
    if (k === 'n' || k === 'N') return use(() => step(k === 'n' ? 1 : -1));
    if (k === ':' || k === '/') return use(() => openEx(k));
    if ('iIaAoOxXdDcCsSpPrRJu'.includes(k)) return use(() => say('E21: Cannot make changes, \'modifiable\' is off', true));
    count = '';
  });

  /* ---------- Applesoft prompt ---------- */
  const log = $('#log'), basicIn = $('#basic-in'), field = $('.field');
  const print = t => { const d = document.createElement('div'); d.textContent = t; log.append(d); while (log.children.length > 24) log.firstChild.remove(); };
  const caret = () => field.style.setProperty('--n', basicIn.selectionStart ?? basicIn.value.length);
  ['input', 'keyup', 'click', 'focus', 'select'].forEach(t => basicIn.addEventListener(t, caret));
  $('.term').addEventListener('click', () => { if (!String(getSelection())) basicIn.focus({ preventScroll: true }); });
  basicIn.addEventListener('keydown', e => { if (e.key === 'Escape') basicIn.blur(); });

  // Numbers the way Applesoft prints them: 9 digits, no zero before the point.
  function num(v) {
    if (v === 0) return '0';
    const a = Math.abs(v);
    if (a >= 999999999.5 || a < .01) {
      let [m, x] = v.toExponential(8).split('e'); m = String(+m).replace(/^(-?)0\./, '$1.');
      return `${m}E${x[0]}${x.slice(1).padStart(2, '0')}`;
    }
    return String(+v.toPrecision(9)).replace(/^(-?)0\./, '$1.');
  }
  function evaluate(src) {
    const t = src.match(/\d*\.?\d+(?:E[+-]?\d+)?|\d+\.|[-+*\/^()]/g) || [];
    if (t.join('') !== src.replace(/\s+/g, '')) throw '?SYNTAX ERROR';
    let i = 0;
    const atom = () => {
      const x = t[i++];
      if (x === '-') return -power(); if (x === '+') return power();
      if (x === '(') { const v = sum(); if (t[i++] !== ')') throw '?SYNTAX ERROR'; return v; }
      if (x === undefined || isNaN(+x)) throw '?SYNTAX ERROR';
      return +x;
    };
    const power = () => { let v = atom(); while (t[i] === '^') { i++; v = Math.pow(v, atom()); } return v; };
    const product = () => { let v = power(); while (t[i] === '*' || t[i] === '/') { const o = t[i++], r = power(); if (o === '/' && r === 0) throw '?DIVISION BY ZERO ERROR'; v = o === '*' ? v * r : v / r; } return v; };
    const sum = () => { let v = product(); while (t[i] === '+' || t[i] === '-') v = t[i++] === '+' ? v + product() : v - product(); return v; };
    const v = sum();
    if (i < t.length) throw '?SYNTAX ERROR';
    if (Number.isNaN(v)) throw '?ILLEGAL QUANTITY ERROR';
    if (Math.abs(v) > 1.7e38) throw '?OVERFLOW ERROR';
    return num(v);
  }
  function basic(src) {
    const cmd = src.trim().toUpperCase();
    if (!cmd) return;
    let m;
    if (/^CATALOG(,[SDV]\d+)*$/.test(cmd)) {
      print(''); print('DISK VOLUME 254'); print('');
      catalog.forEach(a => print(a.textContent.toUpperCase()));
      return print('');
    }
    if ((m = cmd.match(/^(RUN|LOAD|BRUN|BLOAD|EXEC)\s*(.*)$/))) {
      const [, verb, name] = m, f = findFile(name), binary = name.split(',')[0].trim() === 'TAMER.PIC';
      if (!name) { if (verb === 'RUN') return openFile(current); return print('?SYNTAX ERROR'); }
      if (!f && !binary && !textFiles.has(name)) return print('FILE NOT FOUND');
      if (binary && verb[0] === 'B') { setPic(true); return glide(innerWidth <= 640 ? topOf(pic) : 0); }
      if (textFiles.has(name) && verb === 'EXEC') { const tf = textFiles.get(name); if (tf.external) window.open(tf.href, '_blank', 'noopener'); else location.href = tf.href; return; }
      if (f && (verb === 'RUN' || verb === 'LOAD')) return openFile(f);
      return print('FILE TYPE MISMATCH');
    }
    if ((m = cmd.match(/^LIST\s*(\d*)$/))) return m[1] ? goLine(+m[1]) : openFile(current);
    // BYE is the ProDOS command. The others are what people try first.
    if (/^(BYE|SHUTDOWN\b.*|POWER ?OFF|EXIT|QUIT|LOGOUT|:?Q!?)$/.test(cmd)) return powerOff();
    if (cmd === 'HOME') { log.textContent = ''; return; }
    if (cmd === 'INVERSE') return setBg('light');
    if (cmd === 'NORMAL') return setBg('dark');
    if (cmd === 'HGR') { setPic(false); return glide(innerWidth <= 640 ? topOf(pic) : 0); }
    if ((m = cmd.match(/^PR\s*#\s*(\d)$/))) { if (m[1] === '6') { log.textContent = ''; basicIn.blur(); scrollTo({ top: 0, behavior: 'instant' }); if (!reduced.matches) boot(); } return; }
    if ((m = cmd.match(/^(?:PRINT|\?)\s*(.*)$/))) {
      if (!m[1]) return print('');
      const s = src.trim().match(/"([^"]*)"?$/);
      if (/^"/.test(m[1])) return /^"[^"]*"?$/.test(m[1]) && s ? print(s[1]) : print('?SYNTAX ERROR');
      try { return print(evaluate(m[1])); } catch (err) { return print(typeof err === 'string' ? err : '?SYNTAX ERROR'); }
    }
    if (/^(TEXT|NEW|CLEAR|FP|REM.*)$/.test(cmd)) return;
    print('?SYNTAX ERROR');
  }
  $('#basic').addEventListener('submit', e => {
    e.preventDefault();
    const v = basicIn.value; print(']' + v); basicIn.value = ''; caret(); basic(v);
    if (document.activeElement === basicIn && !frame) basicIn.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  });

  /* ---------- links inside the page ---------- */
  catalog.forEach(a => a.addEventListener('click', e => {
    if (!a.hash || a.origin !== location.origin || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const f = files.find(x => '#' + x.el.id === a.hash);
    if (f) { e.preventDefault(); openFile(f); }
  }));
  addEventListener('popstate', () => { const f = files.find(x => '#' + x.el.id === location.hash); openFile(f || files[0], false); });
  status();
})();
