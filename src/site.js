// Preserve bookmarks for the merged punctuation variant of serving humanity.
(() => {
  const url=new URL(location.href);
  if(url.searchParams.get('subject')==='5A637BBBB913426BA5FEBBC58E0A6BF2-09862a80'){
    url.searchParams.set('subject','5A637BBBB913426BA5FEBBC58E0A6BF2');
    history.replaceState({},'',url);
  }
})();
// Apply a saved preference before styles paint, on every page.
(() => {
  const root = document.documentElement;
  let saved;
  try { saved = localStorage.getItem('pi-theme'); } catch {}
  root.dataset.theme = saved === 'dark' ? 'dark' : 'light';
  const sync = () => {
    const dark = root.dataset.theme === 'dark';
    document.getElementById('theme-toggle')?.setAttribute('aria-checked', String(dark));
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#151d19' : '#f7f6f0');
  };
  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.getElementById('theme-toggle');
    toggle.addEventListener('click', () => {
      root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('pi-theme', root.dataset.theme); } catch {}
      sync();
    });
    // privacy.html and support.html have the theme switch but no About dialog.
    const dialog = document.getElementById('about-dialog');
    if (dialog) {
      for (const id of ['about-open', 'footer-about']) {
        document.getElementById(id)?.addEventListener('click', () => {
          dialog.showModal();
          const stats=document.getElementById('about-stats');
          import('./about-stats.mjs').then(module=>module.showAboutStats(stats)).catch(()=>{stats.textContent='Collection statistics are temporarily unavailable.';});
        });
      }
      document.getElementById('about-close')?.addEventListener('click', () => dialog.close());
      dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
      });
    }
    // Catalog view's Propose a correction link opens the item being read.
    const propose = document.getElementById('footer-propose');
    if (propose) {
      const withItem = () => {
        const id = new URLSearchParams(location.search).get('id'), url = new URL(propose.href);
        url.search = id ? '?id=' + encodeURIComponent(id) : '';
        propose.href = url.href;
      };
      for (const type of ['pointerdown', 'focus', 'click']) propose.addEventListener(type, withItem);
    }
    sync();
  });
  window.addEventListener('storage', event => {
    if (event.key !== 'pi-theme') return;
    root.dataset.theme = event.newValue === 'dark' ? 'dark' : 'light';
    sync();
  });
})();
