/*
 * playlist.js - the playlist dialog: available songs on the left (sortable),
 * the playlist on the right, arrow buttons to move songs (or all of them) between them, and
 * Move up / Move down (or dragging a song) to reorder the playlist. Changes
 * are saved at once.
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
  const addAllBtn = document.getElementById('pl-add-all');
  const removeAllBtn = document.getElementById('pl-remove-all');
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
    addAllBtn.disabled = availEl.options.length === 0;
    removeAllBtn.disabled = music.playlist.length === 0;
    upBtn.disabled = li <= 0;
    downBtn.disabled = li < 0 || li >= music.playlist.length - 1;
  }

  /** Change the playlist from the dialog (which redraws itself afterwards, not on the change event). */
  let changing = false;
  function setPlaylist(list) {
    changing = true;
    try { music.setPlaylist(list); } finally { changing = false; }
  }

  function add() {
    const i = availEl.selectedIndex;
    if (i < 0) return;
    const path = availEl.value;
    // then select the song that was below it (or above, at the end), so several can be added in a row
    const next = availEl.options[i + 1] || availEl.options[i - 1];
    setPlaylist([...music.playlist, path]);
    render(next ? next.value : '', listEl.selectedIndex);
  }

  function remove() {
    const i = listEl.selectedIndex;
    if (i < 0) return;
    const path = music.playlist[i];
    const list = music.playlist.slice();
    list.splice(i, 1);
    setPlaylist(list);
    render(path, Math.min(i, list.length - 1));   // the song that was below it (or the new last one)
  }

  /** Add every available song to the end of the playlist, in the order they are listed. */
  function addAll() {
    if (!availEl.options.length) return;
    const sel = listEl.selectedIndex;
    setPlaylist([...music.playlist, ...Array.from(availEl.options, (o) => o.value)]);
    render('', sel);
  }

  /** Empty the playlist: every song goes back to the available list. */
  function removeAll() {
    if (!music.playlist.length) return;
    setPlaylist([]);
    render('', -1);
  }

  /** Move the playlist's song at index i to index j. */
  function moveTo(i, j) {
    if (i < 0 || j < 0 || i >= music.playlist.length || j >= music.playlist.length || i === j) return;
    const list = music.playlist.slice();
    list.splice(j, 0, list.splice(i, 1)[0]);
    setPlaylist(list);
    const top = listEl.scrollTop;
    render(availEl.value, j);
    listEl.scrollTop = top;
  }
  const move = (d) => moveTo(listEl.selectedIndex, listEl.selectedIndex + d);

  // Drag a song up or down the playlist: it moves as the pointer passes the
  // other songs. (Browsers don't support HTML drag and drop on a list box's
  // options, so this follows the mouse instead.)
  let dragFrom = -1;
  listEl.addEventListener('mousedown', (e) => {
    if (e.button === 0 && e.target.tagName === 'OPTION') dragFrom = e.target.index;
  });
  listEl.addEventListener('mousemove', (e) => {
    if (dragFrom < 0) return;
    if (!(e.buttons & 1)) { endDrag(); return; }
    if (e.target.tagName !== 'OPTION') return;
    const to = e.target.index;
    listEl.classList.add('dragging');
    if (to !== dragFrom) { moveTo(dragFrom, to); dragFrom = to; }
    else listEl.selectedIndex = to;
  });
  function endDrag() {
    if (dragFrom < 0) return;
    listEl.selectedIndex = dragFrom;
    dragFrom = -1;
    listEl.classList.remove('dragging');
    update();
  }
  window.addEventListener('mouseup', endDrag);

  addBtn.addEventListener('click', add);
  removeBtn.addEventListener('click', remove);
  addAllBtn.addEventListener('click', addAll);
  removeAllBtn.addEventListener('click', removeAll);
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
  music.onChange((kind) => { if (kind === 'change' && dialog.open && !changing) render(); });

  X.playlistDialog = {
    open() {
      render('', -1);
      dialog.showModal();
      (availEl.options.length ? availEl : listEl).focus();
    },
  };
})(globalThis.XMAS);
