(function () {
  /* --- Theme switcher (shared localStorage key 'theme' with /classic/) --- */
  function applyTheme(mode) {
    const isLight = mode === 'light';
    document.body.classList.toggle('light-mode', isLight);
    const btn = document.querySelector('.theme-switcher');
    if (btn) btn.textContent = isLight ? '☀️' : '🌙';
    document.querySelectorAll('blockquote.twitter-tweet').forEach(el => {
      el.setAttribute('data-theme', isLight ? 'light' : 'dark');
    });
  }

  window.toggleTheme = function () {
    const mode = document.body.classList.contains('light-mode') ? 'dark' : 'light';
    applyTheme(mode);
    try { localStorage.setItem('theme', mode); } catch (e) {}
  };

  (function initTheme() {
    let saved = null;
    try { saved = localStorage.getItem('theme'); } catch (e) {}
    if (saved) {
      applyTheme(saved);
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
      applyTheme('light');
    }
  })();

  /* --- Tag filtering on /blog/ index --- */
  const tagButtons = document.querySelectorAll('.tag-btn[data-tag]');
  if (tagButtons.length) {
    const items = document.querySelectorAll('.post-item');
    const groups = document.querySelectorAll('.year-group');

    function filterTag(tag) {
      tagButtons.forEach(btn => btn.classList.toggle('active', btn.dataset.tag === tag));
      items.forEach(item => {
        const tags = (item.dataset.tags || '').split('|').filter(Boolean);
        const show = !tag || tags.includes(tag);
        item.classList.toggle('hidden', !show);
      });
      groups.forEach(group => {
        const visible = group.querySelector('.post-item:not(.hidden)');
        group.hidden = !visible;
      });
      const url = new URL(window.location.href);
      if (tag) url.searchParams.set('tag', tag);
      else url.searchParams.delete('tag');
      history.replaceState(null, '', url.toString());
    }

    tagButtons.forEach(btn => btn.addEventListener('click', () => filterTag(btn.dataset.tag)));
    const initialTag = new URLSearchParams(window.location.search).get('tag');
    if (initialTag) filterTag(initialTag);
  }

  /* --- Subscribe form --- */
  document.querySelectorAll('.subscribe-form').forEach(form => {
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const status = form.parentElement.querySelector('.form-status');
      const submitBtn = form.querySelector('button[type="submit"]');
      const emailInput = form.querySelector('input[name="email"]');
      const hpInput = form.querySelector('input[name="website"]');

      const email = (emailInput.value || '').trim();
      if (!email) return;

      submitBtn.disabled = true;
      status.className = 'form-status';
      status.textContent = 'Subscribing...';

      try {
        const res = await fetch('/api/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, website: hpInput ? hpInput.value : '' }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not subscribe right now.');
        status.className = 'form-status ok';
        status.textContent = data.message || 'Subscribed! Thanks for reading.';
        emailInput.value = '';
      } catch (err) {
        status.className = 'form-status err';
        status.textContent = err.message || 'Something went wrong. Please try again.';
      } finally {
        submitBtn.disabled = false;
      }
    });
  });

  /* --- Simple comments --- */
  const commentsSection = document.querySelector('.comments-section[data-slug]');
  if (commentsSection) {
    const slug = commentsSection.dataset.slug;
    const listEl = commentsSection.querySelector('.comment-list');
    const emptyEl = commentsSection.querySelector('.comments-empty');
    const form = commentsSection.querySelector('.comment-form');
    const status = commentsSection.querySelector('.form-status');

    function formatDate(iso) {
      try {
        const d = new Date(iso);
        if (isNaN(d.getTime())) return '';
        return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
      } catch (e) {
        return '';
      }
    }

    function renderComment(c) {
      const li = document.createElement('li');
      li.className = 'comment-item';

      const meta = document.createElement('div');
      meta.className = 'comment-meta';

      const author = document.createElement('span');
      author.className = 'comment-author';
      author.textContent = c.author || 'Anonymous';

      const date = document.createElement('span');
      date.className = 'comment-date';
      date.textContent = formatDate(c.created_at);

      meta.appendChild(author);
      meta.appendChild(date);

      const body = document.createElement('p');
      body.className = 'comment-body';
      body.textContent = c.body || '';

      li.appendChild(meta);
      li.appendChild(body);
      return li;
    }

    async function loadComments() {
      try {
        const res = await fetch('/api/comments?slug=' + encodeURIComponent(slug));
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        const comments = Array.isArray(data.comments) ? data.comments : [];
        listEl.innerHTML = '';
        if (comments.length === 0) {
          emptyEl.hidden = false;
          emptyEl.textContent = 'No comments yet. Be the first to say hi.';
        } else {
          emptyEl.hidden = true;
          comments.forEach(c => listEl.appendChild(renderComment(c)));
        }
      } catch (e) {
        emptyEl.hidden = false;
        emptyEl.textContent = 'Comments will appear here once the comments API is live.';
      }
    }

    loadComments();

    if (form) {
      form.addEventListener('submit', async event => {
        event.preventDefault();
        const authorInput = form.querySelector('input[name="author"]');
        const bodyInput = form.querySelector('textarea[name="body"]');
        const hpInput = form.querySelector('input[name="website"]');
        const submitBtn = form.querySelector('button[type="submit"]');

        const author = (authorInput.value || '').trim();
        const body = (bodyInput.value || '').trim();
        if (!author || !body) return;

        submitBtn.disabled = true;
        status.className = 'form-status';
        status.textContent = 'Posting...';

        try {
          const res = await fetch('/api/comments', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              slug,
              author,
              body,
              website: hpInput ? hpInput.value : '',
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || 'Could not post comment right now.');

          if (data.comment) {
            emptyEl.hidden = true;
            listEl.appendChild(renderComment(data.comment));
          }
          bodyInput.value = '';
          status.className = 'form-status ok';
          status.textContent = 'Comment posted!';
        } catch (err) {
          status.className = 'form-status err';
          status.textContent = err.message || 'Could not post comment right now.';
        } finally {
          submitBtn.disabled = false;
        }
      });
    }
  }
})();
