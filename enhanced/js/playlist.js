/*
 * playlist.js - the playlist dialog: available songs on the left (sortable),
 * the playlist on the right, arrow buttons to move songs between them, and
 * Move up / Move down to reorder the playlist. Changes are saved at once.
 */
(function (X) {
  'use strict';
  const { music } = X;

  const dialog = document.getElementById('playlist-dialog');
  const sortSel = document.getElementById('pl-sort');
  const availEl = document.getElementById('pl-available');
  const listEl = document.getElementById('pl-list');
  const addBtn = document.getElementById('pl-add');
  const removeBtn = document.getElementById('pl-remove');
  const upBtn = document.getElementById('pl-up');
  const downBtn = document.getElementById('pl-down');
  const countEl = document.getElementById('pl-count');
  const SORT_KEY = 'c64christmas.enhanced.sort';

  const cmp = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
  /** Empty fields sort after the rest. */
  const cmpField = (a, b) => (!a && b ? 1 : a && !b ? -1 : cmp(a, b));
  const fileName = (s) => s.path;

  const SORTS = {
    file: { label: (s) => fileName(s), compare: (a, b) => cmp(a.path, b.path) },
    title: { label: (s) => s.title, compare: (a, b) => cmp(a.title, b.title) || cmp(a.path, b.path) },
    album: {
      label: (s) => `${s.album || '(no album)'} — ${s.title}`,
      compare: (a, b) => cmpField(a.album, b.album) || cmp(a.title, b.title) || cmp(a.path, b.path),
    },
    artist: {
      label: (s) => `${s.artist || '(no artist)'} — ${s.title}`,
      compare: (a, b) => cmpField(a.artist, b.artist) || cmp(a.title, b.title) || cmp(a.path, b.path),
    },
  };

  try { const s = localStorage.getItem(SORT_KEY); if (SORTS[s]) sortSel.value = s; } catch (e) { /* no storage */ }

  const playlistLabel = (s, i) =>
    `${i === music.index && music.current && music.current.path === s.path ? '♪ ' : ''}${s.title}${s.artist ? ' — ' + s.artist : ''}`;

  function option(song, text) {
    const o = document.createElement('option');
    o.value = song.path;
    o.textContent = text;
    o.title = song.path;
    return o;
  }

  /** Redraw both lists, keeping (or setting) the selections. */
  function render(selAvail = availEl.value, selList = listEl.selectedIndex) {
    const sort = SORTS[sortSel.value] || SORTS.file;
    const avail = music.available().sort(sort.compare);
    availEl.replaceChildren(...avail.map((s) => option(s, sort.label(s))));
    if (selAvail && avail.some((s) => s.path === selAvail)) availEl.value = selAvail;

    listEl.replaceChildren(...music.playlist.map((p, i) => option(music.byPath.get(p), playlistLabel(music.byPath.get(p), i))));
    if (selList >= 0 && selList < music.playlist.length) listEl.selectedIndex = selList;
    countEl.textContent = `${music.playlist.length} of ${music.songs.length} songs`;
    update();
  }

  /** Enable the buttons that apply to the current selections. */
  function update() {
    const li = listEl.selectedIndex;
    addBtn.disabled = availEl.selectedIndex < 0;
    removeBtn.disabled = li < 0;
    upBtn.disabled = li <= 0;
    downBtn.disabled = li < 0 || li >= music.playlist.length - 1;
  }

  function add() {
    const i = availEl.selectedIndex;
    if (i < 0) return;
    const path = availEl.value;
    music.setPlaylist([...music.playlist, path]);
    // select the next available song, so several can be added in a row
    const next = availEl.options[i + 1] || availEl.options[i - 1];
    render(next ? next.value : '', listEl.selectedIndex);
  }

  function remove() {
    const i = listEl.selectedIndex;
    if (i < 0) return;
    const path = music.playlist[i];
    const list = music.playlist.slice();
    list.splice(i, 1);
    music.setPlaylist(list);
    render(path, Math.min(i, list.length - 1));
  }

  function move(d) {
    const i = listEl.selectedIndex, j = i + d;
    if (i < 0 || j < 0 || j >= music.playlist.length) return;
    const list = music.playlist.slice();
    [list[i], list[j]] = [list[j], list[i]];
    music.setPlaylist(list);
    render(availEl.value, j);
  }

  addBtn.addEventListener('click', add);
  removeBtn.addEventListener('click', remove);
  upBtn.addEventListener('click', () => move(-1));
  downBtn.addEventListener('click', () => move(1));
  availEl.addEventListener('change', update);
  listEl.addEventListener('change', update);
  availEl.addEventListener('dblclick', add);
  listEl.addEventListener('dblclick', remove);
  availEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  listEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Delete') { e.preventDefault(); remove(); } });
  sortSel.addEventListener('change', () => {
    try { localStorage.setItem(SORT_KEY, sortSel.value); } catch (e) { /* no storage */ }
    render();
  });
  for (const b of dialog.querySelectorAll('[data-close]')) b.addEventListener('click', () => dialog.close());

  // Keep the "now playing" mark up to date while the dialog is open.
  music.onChange((kind) => { if (kind === 'change' && dialog.open) render(); });

  X.playlistDialog = {
    open() {
      render('', -1);
      dialog.showModal();
      (availEl.options.length ? availEl : listEl).focus();
    },
  };
})(globalThis.XMAS);
