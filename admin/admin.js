(function () {
  /* --- Theme switcher (shared with /classic/ and /blog/) --- */
  function applyTheme(mode) {
    const isLight = mode === 'light';
    document.body.classList.toggle('light-mode', isLight);
    const btn = document.querySelector('.theme-switcher');
    if (btn) btn.textContent = isLight ? '☀️' : '🌙';
  }
  window.toggleTheme = function () {
    const mode = document.body.classList.contains('light-mode') ? 'dark' : 'light';
    applyTheme(mode);
    try { localStorage.setItem('theme', mode); } catch (e) {}
  };
  (function initTheme() {
    let saved = null;
    try { saved = localStorage.getItem('theme'); } catch (e) {}
    if (saved) applyTheme(saved);
    else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) applyTheme('light');
  })();

  const $ = id => document.getElementById(id);

  /* --- State --- */
  const state = {
    source: 'new', // 'new' | 'draft' | 'published'
    slugTouched: false,
    drafts: [],
    published: [],
    draftAssets: new Set(),
    subscribers: [],
    comments: [],
    imgSeq: 0,
  };

  function todayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function slugify(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/['’"]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function setStatus(el, msg, kind = '') {
    el.className = 'form-status' + (kind ? ' ' + kind : '');
    el.innerHTML = msg;
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      credentials: 'same-origin',
      ...opts,
      headers: {
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  /* --- Lightweight Markdown + Embed Previewer --- */
  function resolveAssetUrl(src) {
    if (/^https?:\/\//i.test(src) || src.startsWith('/')) return src;
    const slug = $('post-slug').value.trim();
    if (!slug) return src;
    if (state.draftAssets.has(src)) {
      return `/api/admin/asset?slug=${encodeURIComponent(slug)}&name=${encodeURIComponent(src)}`;
    }
    return `/blog/${slug}/${src}`;
  }

  function inlineMd(text) {
    let s = escapeHtml(text);
    // Inline code
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    // Images
    s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, src) => {
      const url = resolveAssetUrl(src.trim());
      return `<img src="${escapeHtml(url)}" alt="${alt}" loading="lazy">`;
    });
    // Links
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    // Bold / Italic / Strike
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/~~([^~]+)~~/g, '<s>$1</s>');
    s = s.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
    return s;
  }

  function renderPreview(md) {
    const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }

      // Fenced code block
      if (line.trim().startsWith('```')) {
        const buf = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          buf.push(lines[i]);
          i++;
        }
        i++;
        out.push(`<pre><code>${escapeHtml(buf.join('\n'))}</code></pre>`);
        continue;
      }

      // Headings
      const hm = line.match(/^(#{1,4})\s+(.*)$/);
      if (hm) {
        const lvl = Math.min(4, hm[1].length + 1);
        out.push(`<h${lvl}>${inlineMd(hm[2])}</h${lvl}>`);
        i++;
        continue;
      }

      // Horizontal rule
      if (/^---+$/.test(line.trim())) {
        out.push('<hr>');
        i++;
        continue;
      }

      // Blockquote
      if (line.startsWith('>')) {
        const q = [];
        while (i < lines.length && lines[i].startsWith('>')) {
          q.push(lines[i].replace(/^>\s?/, ''));
          i++;
        }
        out.push(`<blockquote><p>${inlineMd(q.join(' '))}</p></blockquote>`);
        continue;
      }

      // Unordered list
      if (/^[-*]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
          items.push(`<li>${inlineMd(lines[i].replace(/^[-*]\s+/, ''))}</li>`);
          i++;
        }
        out.push(`<ul>${items.join('')}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
          items.push(`<li>${inlineMd(lines[i].replace(/^\d+\.\s+/, ''))}</li>`);
          i++;
        }
        out.push(`<ol>${items.join('')}</ol>`);
        continue;
      }

      // Standalone YouTube / Spotify / Tweet preview
      const trimmed = line.trim();
      const ytM = trimmed.match(/^(?:https?:\/\/(?:www\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11}))/);
      if (ytM && !trimmed.includes(' ')) {
        out.push(`<div class="embed-video"><iframe src="https://www.youtube-nocookie.com/embed/${ytM[1]}" loading="lazy" allowfullscreen></iframe></div>`);
        i++;
        continue;
      }
      const spM = trimmed.match(/^https?:\/\/open\.spotify\.com\/(?:embed-podcast\/|embed\/)?(episode|track|album|playlist|show)\/([A-Za-z0-9]+)/);
      if (spM && !trimmed.includes(' ')) {
        const h = (spM[1] === 'episode' || spM[1] === 'track') ? 152 : 352;
        out.push(`<div class="embed-spotify"><iframe src="https://open.spotify.com/embed/${spM[1]}/${spM[2]}?theme=0" width="100%" height="${h}" loading="lazy"></iframe></div>`);
        i++;
        continue;
      }
      const twM = trimmed.match(/^https?:\/\/(?:twitter\.com|x\.com)\/([A-Za-z0-9_]+)\/status\/(\d+)/);
      if (twM && !trimmed.includes(' ')) {
        out.push(`<blockquote>Tweet embed: <a href="${escapeHtml(trimmed)}" target="_blank" rel="noopener">${escapeHtml(trimmed)}</a></blockquote>`);
        i++;
        continue;
      }

      // Standalone image
      const im = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      if (im) {
        const url = resolveAssetUrl(im[2].trim());
        const cap = im[1].trim() ? `<figcaption>${escapeHtml(im[1].trim())}</figcaption>` : '';
        out.push(`<figure><img src="${escapeHtml(url)}" alt="${escapeHtml(im[1])}" loading="lazy">${cap}</figure>`);
        i++;
        continue;
      }

      // Paragraph
      const p = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|---+$|>|[-*]\s|\d+\.\s)/.test(lines[i])) {
        p.push(lines[i]);
        i++;
      }
      out.push(`<p>${inlineMd(p.join(' '))}</p>`);
    }

    return out.join('\n') || '<p class="muted-item">Preview will appear here...</p>';
  }

  function updatePreview() {
    const title = $('post-title').value.trim();
    const date = $('post-date').value.trim();
    const header = title
      ? `<h1>${escapeHtml(title)}</h1>${date ? `<p class="desc">${escapeHtml(date)}</p>` : ''}`
      : '';
    $('post-preview').innerHTML = header + renderPreview($('post-body').value);
  }

  /* --- Tabs & View modes --- */
  document.querySelectorAll('.tab-btn[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-panel').forEach(p => { p.hidden = p.id !== 'tab-' + target; });
      if (target === 'subscribers') loadSubscribers();
      if (target === 'comments') loadComments();
    });
  });

  document.querySelectorAll('.mode-btn[data-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-btn').forEach(b => b.classList.toggle('active', b === btn));
      const panes = $('panes');
      panes.className = 'editor-panes mode-' + btn.dataset.mode;
      updatePreview();
    });
  });

  /* --- Editor state helpers --- */
  function setFormState(post) {
    state.source = post.source || 'new';
    state.slugTouched = state.source !== 'new';
    state.draftAssets = new Set(post.assets || []);
    state.imgSeq = state.draftAssets.size;

    $('post-title').value = post.title || '';
    $('post-slug').value = post.slug || '';
    $('post-date').value = post.date || todayIso();
    $('post-tags').value = Array.isArray(post.tags) ? post.tags.join(', ') : (post.tags || '');
    $('post-desc').value = post.description || '';
    $('post-body').value = post.body || '';

    const badge = $('post-badge');
    if (state.source === 'published') {
      badge.textContent = post.draft ? 'Published (hidden draft)' : 'Published';
      $('btn-publish').textContent = 'Update Published';
      $('btn-unpublish').hidden = Boolean(post.draft);
      $('btn-delete-draft').hidden = true;
    } else if (state.source === 'draft') {
      badge.textContent = 'Saved draft';
      $('btn-publish').textContent = 'Publish';
      $('btn-unpublish').hidden = true;
      $('btn-delete-draft').hidden = false;
    } else {
      badge.textContent = 'New draft';
      $('btn-publish').textContent = 'Publish';
      $('btn-unpublish').hidden = true;
      $('btn-delete-draft').hidden = true;
    }

    setStatus($('editor-status'), '');
    updatePreview();
    renderSidebars();
  }

  function renderSidebars() {
    const activeSlug = $('post-slug').value.trim();

    const draftUl = $('draft-list');
    draftUl.innerHTML = '';
    if (!state.drafts.length) {
      draftUl.innerHTML = '<li class="muted-item">No drafts yet</li>';
    } else {
      state.drafts.forEach(d => {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = d.title || d.slug;
        btn.title = d.slug;
        if (state.source === 'draft' && d.slug === activeSlug) btn.classList.add('active');
        btn.addEventListener('click', () => openPost(d.slug, 'draft'));
        li.appendChild(btn);
        draftUl.appendChild(li);
      });
    }

    const q = ($('pub-filter').value || '').trim().toLowerCase();
    const pubUl = $('pub-list');
    pubUl.innerHTML = '';
    const filtered = state.published.filter(item => {
      if (!q) return true;
      return (
        (item.title || '').toLowerCase().includes(q) ||
        (item.slug || '').toLowerCase().includes(q) ||
        (item.date || '').includes(q)
      );
    });
    if (!filtered.length) {
      pubUl.innerHTML = '<li class="muted-item">No matching posts</li>';
    } else {
      filtered.forEach(item => {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'post-row-btn';
        btn.title = `${item.title} (${item.slug})`;

        const titleSpan = document.createElement('span');
        titleSpan.className = 'post-row-title';
        titleSpan.textContent = item.title || item.slug;

        const metaSpan = document.createElement('span');
        metaSpan.className = 'post-row-date';
        metaSpan.textContent = (item.date || '') + (item.draft ? ' · hidden' : '');

        btn.appendChild(titleSpan);
        if (metaSpan.textContent) btn.appendChild(metaSpan);

        if (state.source === 'published' && item.slug === activeSlug) btn.classList.add('active');
        btn.addEventListener('click', () => openPost(item.slug, 'published'));
        li.appendChild(btn);
        pubUl.appendChild(li);
      });
    }
  }

  async function loadPostsList() {
    const data = await api('/api/admin/posts');
    state.drafts = data.drafts || [];
    state.published = (data.published || []).map(p =>
      typeof p === 'string' ? { slug: p, title: p, date: '', draft: false } : p
    );
    state.published.sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.slug.localeCompare(b.slug));
    if (data.githubError) {
      showAuthBanner('GitHub connection note: ' + data.githubError);
    }
    renderSidebars();
  }

  async function openPost(slug, source) {
    setStatus($('editor-status'), 'Loading...');
    try {
      const data = await api(`/api/admin/post?slug=${encodeURIComponent(slug)}&source=${encodeURIComponent(source)}`);
      setFormState(data.post);
    } catch (err) {
      setStatus($('editor-status'), escapeHtml(err.message), 'err');
    }
  }

  function gatherForm() {
    return {
      title: $('post-title').value.trim(),
      slug: $('post-slug').value.trim().toLowerCase(),
      date: $('post-date').value.trim() || todayIso(),
      tags: $('post-tags').value.split(',').map(t => t.trim()).filter(Boolean),
      description: $('post-desc').value.trim(),
      body: $('post-body').value,
    };
  }

  async function saveDraft() {
    const payload = gatherForm();
    if (!payload.slug && payload.title) {
      payload.slug = slugify(payload.title);
      $('post-slug').value = payload.slug;
    }
    if (!payload.slug) {
      setStatus($('editor-status'), 'Enter a title or slug first.', 'err');
      return;
    }
    setStatus($('editor-status'), 'Saving draft...');
    try {
      const res = await api('/api/admin/draft', { method: 'POST', body: JSON.stringify(payload) });
      state.source = 'draft';
      state.slugTouched = true;
      $('post-badge').textContent = 'Saved draft';
      $('btn-delete-draft').hidden = false;
      setStatus($('editor-status'), escapeHtml(res.message || 'Draft saved.'), 'ok');
      await loadPostsList();
    } catch (err) {
      setStatus($('editor-status'), escapeHtml(err.message), 'err');
    }
  }

  async function publishPost(unpublish = false) {
    const payload = gatherForm();
    if (!payload.title) {
      setStatus($('editor-status'), 'Title is required to publish.', 'err');
      return;
    }
    if (!payload.slug) {
      payload.slug = slugify(payload.title);
      $('post-slug').value = payload.slug;
    }
    if (unpublish && !confirm(`Unpublish "${payload.title}" and move it back to drafts?`)) return;

    setStatus($('editor-status'), unpublish ? 'Unpublishing...' : 'Publishing to GitHub...');
    $('btn-publish').disabled = true;
    try {
      const res = await api('/api/admin/publish', {
        method: 'POST',
        body: JSON.stringify({ ...payload, unpublish }),
      });
      if (unpublish) {
        state.source = 'draft';
        $('post-badge').textContent = 'Saved draft';
        $('btn-unpublish').hidden = true;
        $('btn-delete-draft').hidden = false;
        setStatus($('editor-status'), escapeHtml(res.message), 'ok');
      } else {
        state.source = 'published';
        state.draftAssets.clear();
        $('post-badge').textContent = 'Published';
        $('btn-publish').textContent = 'Update Published';
        $('btn-unpublish').hidden = false;
        $('btn-delete-draft').hidden = true;
        setStatus(
          $('editor-status'),
          `${escapeHtml(res.message)} <a href="${escapeHtml(res.url)}" target="_blank" rel="noopener">Open post &nearr;</a>`,
          'ok'
        );
      }
      await loadPostsList();
    } catch (err) {
      setStatus($('editor-status'), escapeHtml(err.message), 'err');
    } finally {
      $('btn-publish').disabled = false;
    }
  }

  async function deleteDraft() {
    const slug = $('post-slug').value.trim();
    if (!slug || !confirm(`Delete draft "${slug}"?`)) return;
    setStatus($('editor-status'), 'Deleting draft...');
    try {
      await api(`/api/admin/draft?slug=${encodeURIComponent(slug)}`, { method: 'DELETE' });
      setFormState({ source: 'new', date: todayIso() });
      setStatus($('editor-status'), 'Draft deleted.', 'ok');
      await loadPostsList();
    } catch (err) {
      setStatus($('editor-status'), escapeHtml(err.message), 'err');
    }
  }

  /* --- Client-side image compression (WebP max 1600px) & upload --- */
  function compressImageToWebP(file) {
    return new Promise((resolve, reject) => {
      if (file.type === 'image/gif') {
        const r = new FileReader();
        r.onload = () => resolve({ dataUrl: r.result, mime: 'image/gif', ext: '.gif' });
        r.onerror = reject;
        r.readAsDataURL(file);
        return;
      }
      const img = new Image();
      const objUrl = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(objUrl);
        const maxW = 1600;
        let w = img.naturalWidth;
        let h = img.naturalHeight;
        if (w > maxW) {
          h = Math.round(h * (maxW / w));
          w = maxW;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/webp', 0.82);
        resolve({ dataUrl, mime: 'image/webp', ext: '.webp' });
      };
      img.onerror = err => { URL.revokeObjectURL(objUrl); reject(err); };
      img.src = objUrl;
    });
  }

  function insertAtCursor(textarea, snippet) {
    const start = textarea.selectionStart || 0;
    const end = textarea.selectionEnd || 0;
    const val = textarea.value;
    textarea.value = val.slice(0, start) + snippet + val.slice(end);
    textarea.selectionStart = textarea.selectionEnd = start + snippet.length;
    textarea.focus();
    updatePreview();
  }

  async function handleImageFiles(files) {
    let slug = $('post-slug').value.trim();
    if (!slug && $('post-title').value.trim()) {
      slug = slugify($('post-title').value.trim());
      $('post-slug').value = slug;
    }
    if (!slug) {
      setStatus($('editor-status'), 'Enter a post title or slug before uploading images.', 'err');
      return;
    }

    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      setStatus($('editor-status'), `Compressing & uploading ${escapeHtml(file.name)}...`);
      try {
        const { dataUrl, mime, ext } = await compressImageToWebP(file);
        state.imgSeq += 1;
        const fname = `img-${String(state.imgSeq).padStart(2, '0')}-${Date.now().toString(36).slice(-4)}${ext}`;
        await api('/api/admin/asset', {
          method: 'POST',
          body: JSON.stringify({
            slug,
            filename: fname,
            mime_type: mime,
            data_base64: dataUrl,
          }),
        });
        state.draftAssets.add(fname);
        insertAtCursor($('post-body'), `\n![](${fname})\n`);
        setStatus($('editor-status'), `Uploaded ${escapeHtml(fname)} (will commit on Publish).`, 'ok');
      } catch (err) {
        setStatus($('editor-status'), escapeHtml(err.message), 'err');
      }
    }
  }

  /* --- Subscribers & Comments moderation --- */
  async function loadSubscribers() {
    try {
      const data = await api('/api/admin/subscribers');
      state.subscribers = data.subscribers || [];
      $('sub-count').textContent = state.subscribers.length ? `(${state.subscribers.length})` : '';
      const tbody = $('subs-tbody');
      tbody.innerHTML = '';
      if (!state.subscribers.length) {
        tbody.innerHTML = '<tr><td colspan="3" class="muted-item">No subscribers yet.</td></tr>';
        return;
      }
      state.subscribers.forEach(s => {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td>${escapeHtml(s.email)}</td><td>${escapeHtml((s.created_at || '').slice(0, 10))}</td><td></td>`;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-danger btn-sm';
        btn.textContent = 'Remove';
        btn.addEventListener('click', async () => {
          if (!confirm(`Remove ${s.email}?`)) return;
          await api(`/api/admin/subscribers?id=${s.id}`, { method: 'DELETE' });
          loadSubscribers();
        });
        tr.lastChild.appendChild(btn);
        tbody.appendChild(tr);
      });
    } catch (err) {
      setStatus($('subs-status'), escapeHtml(err.message), 'err');
    }
  }

  function exportSubscribersCsv() {
    const rows = [['email', 'created_at'], ...state.subscribers.map(s => [s.email, s.created_at])];
    const csv = rows.map(r => r.map(v => `"${String(v || '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `subscribers-${todayIso()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function loadComments() {
    try {
      const data = await api('/api/admin/comments');
      state.comments = data.comments || [];
      $('comment-count').textContent = state.comments.length ? `(${state.comments.length})` : '';
      const tbody = $('comments-tbody');
      tbody.innerHTML = '';
      if (!state.comments.length) {
        tbody.innerHTML = '<tr><td colspan="5" class="muted-item">No comments yet.</td></tr>';
        return;
      }
      state.comments.forEach(c => {
        const tr = document.createElement('tr');
        tr.innerHTML =
          `<td><a href="/blog/${escapeHtml(c.slug)}/" target="_blank" rel="noopener">${escapeHtml(c.slug)}</a></td>` +
          `<td>${escapeHtml(c.author)}</td>` +
          `<td>${escapeHtml(c.body)}</td>` +
          `<td>${escapeHtml((c.created_at || '').slice(0, 10))}</td>` +
          `<td></td>`;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-danger btn-sm';
        btn.textContent = 'Delete';
        btn.addEventListener('click', async () => {
          if (!confirm(`Delete comment #${c.id} by ${c.author}?`)) return;
          await api(`/api/admin/comments?id=${c.id}`, { method: 'DELETE' });
          loadComments();
        });
        tr.lastChild.appendChild(btn);
        tbody.appendChild(tr);
      });
    } catch (err) {
      setStatus($('comments-status'), escapeHtml(err.message), 'err');
    }
  }

  function showAuthBanner(msg) {
    const b = $('auth-banner');
    b.hidden = false;
    b.textContent = msg;
  }

  /* --- Wire events --- */
  $('post-title').addEventListener('input', () => {
    if (!state.slugTouched) $('post-slug').value = slugify($('post-title').value);
    updatePreview();
  });
  $('post-slug').addEventListener('input', () => { state.slugTouched = true; });
  $('post-date').addEventListener('input', updatePreview);
  $('post-body').addEventListener('input', updatePreview);
  $('pub-filter').addEventListener('input', renderSidebars);

  $('btn-new').addEventListener('click', () => setFormState({ source: 'new', date: todayIso() }));
  $('btn-save-draft').addEventListener('click', saveDraft);
  $('btn-publish').addEventListener('click', () => publishPost(false));
  $('btn-unpublish').addEventListener('click', () => publishPost(true));
  $('btn-delete-draft').addEventListener('click', deleteDraft);

  $('btn-upload').addEventListener('click', () => $('file-input').click());
  $('file-input').addEventListener('change', e => {
    if (e.target.files.length) handleImageFiles(e.target.files);
    e.target.value = '';
  });

  const bodyEl = $('post-body');
  bodyEl.addEventListener('paste', e => {
    const imgs = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
    if (imgs.length) {
      e.preventDefault();
      handleImageFiles(imgs);
    }
  });
  bodyEl.addEventListener('dragover', e => { e.preventDefault(); bodyEl.classList.add('drag-over'); });
  bodyEl.addEventListener('dragleave', () => bodyEl.classList.remove('drag-over'));
  bodyEl.addEventListener('drop', e => {
    e.preventDefault();
    bodyEl.classList.remove('drag-over');
    if (e.dataTransfer?.files?.length) handleImageFiles(e.dataTransfer.files);
  });

  window.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveDraft();
    }
  });

  $('btn-export-csv').addEventListener('click', exportSubscribersCsv);
  $('btn-refresh-subs').addEventListener('click', loadSubscribers);
  $('btn-refresh-comments').addEventListener('click', loadComments);

  /* --- Boot --- */
  setFormState({ source: 'new', date: todayIso() });
  (async function boot() {
    try {
      const me = await api('/api/admin/me');
      $('admin-email').textContent = me.email || '';
      await Promise.all([loadPostsList(), loadSubscribers(), loadComments()]);
    } catch (err) {
      showAuthBanner(err.message);
    }
  })();
})();
