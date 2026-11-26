// Tab strip: draws the tabs the main process sends and reports clicks, drags and menus.
// Plain browser script (no build step); talks only through window.tabStrip (preload.cjs).
(() => {
  const api = window.tabStrip;
  const tabsEl = document.getElementById('tabs');
  const moreBtn = document.getElementById('more');
  const newBtn = document.getElementById('new');
  const fill = document.getElementById('fill');
  const SVG = 'http://www.w3.org/2000/svg';

  let state = { tabs: [], active: null };
  let drag = null;
  let deferred = null;
  let lastActive = null;

  function icon(paths, size) {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', String(size));
    s.setAttribute('height', String(size));
    s.setAttribute('aria-hidden', 'true');
    for (const d of paths) {
      const p = document.createElementNS(SVG, 'path');
      p.setAttribute('d', d);
      s.append(p);
    }
    return s;
  }

  const FILE = ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z', 'M14 2v4a2 2 0 0 0 2 2h4', 'M16 13H8', 'M16 17H8'];
  const X = ['M18 6 6 18', 'm6 6 12 12'];

  function render() {
    if (drag) {
      deferred = true;
      return;
    }
    const focusedId = document.activeElement && document.activeElement.closest('.tab') ? Number(document.activeElement.closest('.tab').dataset.id) : null;
    const onlyEmpty = state.tabs.length === 1 && !state.tabs[0].hasDoc;
    tabsEl.textContent = '';
    for (const t of state.tabs) {
      const active = t.id === state.active;
      const el = document.createElement('div');
      el.className = `tab${active ? ' is-active' : ''}${t.hasDoc ? '' : ' is-empty'}${onlyEmpty ? ' only-empty' : ''}${t.asleep ? ' is-asleep' : ''}`;
      el.dataset.id = String(t.id);
      el.setAttribute('role', 'tab');
      el.setAttribute('aria-selected', String(active));
      el.tabIndex = active ? 0 : -1;
      const label = t.hasDoc ? t.name : 'New tab';
      el.title = t.hasDoc ? `${t.path || t.name}${t.dirty ? '\nUnsaved changes' : ''}${t.asleep ? '\nSleeping to save memory: reopens when you switch to it' : ''}` : 'New tab';
      el.setAttribute('aria-label', `${label}${t.dirty ? ', unsaved changes' : ''}`);

      const ico = icon(FILE, 14);
      ico.classList.add('ico');
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = label;
      el.append(ico, name);
      if (t.dirty) {
        const dot = document.createElement('span');
        dot.className = 'dot';
        dot.setAttribute('aria-hidden', 'true');
        el.append(dot);
      }
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'x';
      x.tabIndex = -1;
      x.title = 'Close tab (Ctrl+W)';
      x.setAttribute('aria-label', `Close ${label}`);
      x.append(icon(X, 13));
      el.append(x);
      tabsEl.append(el);
    }
    const activeEl = tabsEl.querySelector('.tab.is-active');
    if (activeEl && state.active !== lastActive) activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    lastActive = state.active;
    if (focusedId !== null) tabsEl.querySelector(`.tab[data-id="${focusedId}"]`)?.focus();
    updateOverflow();
    renderCurtain();
  }

  /* ---------- a sleeping tab reopening (the strip then covers the document area) ---------- */

  const curtain = document.getElementById('curtain');
  const curtainName = document.getElementById('curtain-name');
  const curtainNote = document.getElementById('curtain-note');
  const curtainActions = document.getElementById('curtain-actions');
  function renderCurtain() {
    const c = state.curtain;
    curtain.hidden = !c;
    if (!c) return;
    curtain.classList.toggle('is-error', !!c.error);
    curtainName.textContent = c.error ? `${c.name} could not be reopened` : c.name;
    curtainNote.textContent = c.error || 'Reopening…';
    curtainActions.hidden = !c.error;
  }
  document.getElementById('curtain-retry').addEventListener('click', () => state.curtain && api.wake(state.curtain.id));
  document.getElementById('curtain-close').addEventListener('click', () => state.curtain && api.close(state.curtain.id));

  function updateOverflow() {
    moreBtn.hidden = !(tabsEl.scrollWidth > tabsEl.clientWidth + 1);
  }

  const tabOf = (target) => target && target.closest && target.closest('.tab');
  const idOf = (el) => Number(el.dataset.id);

  /* ---------- mouse ---------- */

  tabsEl.addEventListener('pointerdown', (e) => {
    const el = tabOf(e.target);
    if (!el) return;
    if (e.button === 1) {
      e.preventDefault(); // no auto-scroll cursor
      return;
    }
    if (e.button !== 0 || e.target.closest('.x')) return;
    const id = idOf(el);
    if (id !== state.active) {
      // Switch at once (like every browser), and show it here before the main process answers.
      state.active = id;
      api.activate(id);
      render();
    }
    const fresh = tabsEl.querySelector(`.tab[data-id="${id}"]`);
    drag = { id, el: fresh, startX: e.clientX, pointerId: e.pointerId, moved: false, offset: 0 };
    tabsEl.setPointerCapture(e.pointerId);
  });

  tabsEl.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dx = e.clientX - drag.startX;
    if (!drag.moved && Math.abs(dx) < 5) return;
    if (!drag.moved) {
      drag.moved = true;
      drag.el.classList.add('dragging');
    }
    // Keep the tab under the pointer; swap places with a neighbour once its middle is crossed.
    const own = drag.el.getBoundingClientRect();
    const centre = own.left - drag.offset + dx + own.width / 2;
    const others = [...tabsEl.querySelectorAll('.tab')].filter((t) => t !== drag.el);
    let index = 0;
    for (const o of others) {
      const r = o.getBoundingClientRect();
      if (centre > r.left + r.width / 2) index++;
    }
    const current = [...tabsEl.children].indexOf(drag.el);
    if (index !== current) {
      const before = drag.el.getBoundingClientRect().left - drag.offset;
      const ref = others[index] || null;
      tabsEl.insertBefore(drag.el, ref);
      const after = drag.el.getBoundingClientRect().left - drag.offset;
      drag.startX += after - before;
    }
    drag.offset = e.clientX - drag.startX;
    drag.el.style.transform = `translateX(${drag.offset}px)`;
  });

  function endDrag(e, cancelled) {
    if (!drag || (e && e.pointerId !== drag.pointerId)) return;
    const d = drag;
    drag = null;
    try {
      tabsEl.releasePointerCapture(d.pointerId);
    } catch {}
    if (d.moved) {
      const index = [...tabsEl.children].indexOf(d.el);
      d.el.classList.remove('dragging');
      d.el.classList.add('settle');
      d.el.style.transform = '';
      setTimeout(() => d.el.classList.remove('settle'), 140);
      if (!cancelled) {
        // Show the new order right away; the main process confirms it.
        const t = state.tabs.find((x) => x.id === d.id);
        state.tabs = state.tabs.filter((x) => x.id !== d.id);
        state.tabs.splice(index, 0, t);
        api.move(d.id, index);
      }
    }
    if (deferred || cancelled) {
      deferred = null;
      render();
    }
  }
  tabsEl.addEventListener('pointerup', (e) => endDrag(e, false));
  tabsEl.addEventListener('pointercancel', (e) => endDrag(e, true));
  tabsEl.addEventListener('lostpointercapture', (e) => endDrag(e, false));

  tabsEl.addEventListener('click', (e) => {
    const x = e.target.closest('.x');
    const el = tabOf(e.target);
    if (x && el) api.close(idOf(el));
  });

  // Middle click closes.
  tabsEl.addEventListener('auxclick', (e) => {
    const el = tabOf(e.target);
    if (el && e.button === 1) api.close(idOf(el));
  });

  tabsEl.addEventListener('contextmenu', (e) => {
    const el = tabOf(e.target);
    e.preventDefault();
    if (el) api.menu(idOf(el), { x: e.clientX, y: e.clientY });
  });

  tabsEl.addEventListener('dblclick', (e) => {
    if (!tabOf(e.target)) api.newTab();
  });
  fill.addEventListener('dblclick', () => api.newTab());
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  // The mouse wheel scrolls tabs that do not fit.
  tabsEl.addEventListener(
    'wheel',
    (e) => {
      if (tabsEl.scrollWidth <= tabsEl.clientWidth) return;
      tabsEl.scrollLeft += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      e.preventDefault();
    },
    { passive: false },
  );

  newBtn.addEventListener('click', () => api.newTab());
  moreBtn.addEventListener('click', () => {
    const r = moreBtn.getBoundingClientRect();
    api.overflow({ x: r.left, y: r.bottom });
  });

  /* ---------- keyboard (inside the strip) ---------- */

  tabsEl.addEventListener('keydown', (e) => {
    const el = tabOf(e.target);
    if (!el) return;
    const all = [...tabsEl.querySelectorAll('.tab')];
    const i = all.indexOf(el);
    let next = null;
    if (e.key === 'ArrowRight') next = all[(i + 1) % all.length];
    else if (e.key === 'ArrowLeft') next = all[(i - 1 + all.length) % all.length];
    else if (e.key === 'Home') next = all[0];
    else if (e.key === 'End') next = all[all.length - 1];
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      api.activate(idOf(el));
      return;
    } else if (e.key === 'Delete') {
      e.preventDefault();
      api.close(idOf(el));
      return;
    } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      api.menu(idOf(el), { x: r.left + 8, y: r.bottom });
      return;
    }
    if (next) {
      e.preventDefault();
      all.forEach((t) => (t.tabIndex = -1));
      next.tabIndex = 0;
      next.focus();
      next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  });

  new ResizeObserver(updateOverflow).observe(tabsEl);
  window.addEventListener('resize', updateOverflow);

  api.onState((s) => {
    state = s;
    render();
  });
  api.ready();
})();
