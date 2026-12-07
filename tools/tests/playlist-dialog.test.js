// The Enhanced playlist dialog (enhanced/js/playlist.js), run against a small
// fake of the few DOM features it uses: list boxes, buttons and the dialog.
import assert from 'node:assert/strict';
import { load, ENGINE } from './lib/load.js';

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.listeners = {};
    this.disabled = false;
    this.classList = { add() {}, remove() {} };
  }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  dispatch(type, props = {}) {
    const e = { type, target: this, preventDefault() {}, ...props };
    for (const fn of this.listeners[type] || []) fn(e);
  }
  click() { if (!this.disabled) this.dispatch('click'); }
  focus() {}
}

/** A list box (<select size>): its options, selectedIndex and value behave as in a browser. */
class FakeSelect extends FakeElement {
  constructor() { super('select'); this.options = []; this.selectedIndex = -1; this.scrollTop = 0; this.value = ''; }
  get value() { return this.selectedIndex >= 0 ? this.options[this.selectedIndex].value : ''; }
  set value(v) { this.selectedIndex = this.options.findIndex((o) => o.value === v); }
  replaceChildren(...opts) { this.options = opts; opts.forEach((o, i) => { o.index = i; }); this.selectedIndex = -1; }
  /** The user clicks an item. */
  pick(i) { this.selectedIndex = i; this.dispatch('change'); }
  get selectedText() { return this.selectedIndex >= 0 ? this.options[this.selectedIndex].value : null; }
}

function makeDom() {
  const els = {};
  for (const id of ['pl-sort', 'pl-available', 'pl-list']) els[id] = new FakeSelect();
  for (const id of ['pl-add', 'pl-remove', 'pl-add-all', 'pl-remove-all', 'pl-up', 'pl-down', 'pl-count']) els[id] = new FakeElement(id === 'pl-count' ? 'span' : 'button');
  els['pl-sort'].value = 'file';
  els['pl-sort'].replaceChildren(...['file', 'title', 'album', 'artist'].map((v) => Object.assign(new FakeElement('option'), { value: v })));
  els['pl-sort'].value = 'file';
  const dialog = Object.assign(new FakeElement('dialog'), {
    open: false,
    showModal() { this.open = true; },
    close() { this.open = false; },
    querySelectorAll: () => [],
  });
  els['playlist-dialog'] = dialog;
  return {
    els,
    document: { getElementById: (id) => els[id], createElement: (tag) => new FakeElement(tag) },
    window: new FakeElement('window'),
  };
}

/** Load music.js and playlist.js with the fake DOM; the playlist starts as given. */
function openDialog(paths, playlist) {
  const dom = makeDom();
  // the dialog uses these while it runs, so they stay installed (no other test uses them)
  globalThis.document = dom.document;
  globalThis.window = dom.window;
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  const X = load([...ENGINE, 'enhanced/js/music.js', 'enhanced/js/playlist.js']);
  X.music.load({ songs: paths.map((p) => ({ path: p, title: p.toUpperCase(), artist: '', album: '' })) }, null);
  X.music.setPlaylist(playlist);
  X.playlistDialog.open();
  return { X, avail: dom.els['pl-available'], list: dom.els['pl-list'], btn: (id) => dom.els[id], dialog: dom.els['playlist-dialog'] };
}

const SONGS = ['a.mp3', 'b.mp3', 'c.mp3', 'd.mp3', 'e.mp3', 'f.mp3'];
const paths = (sel) => sel.options.map((o) => o.value);

Deno.test('playlist dialog: adding a song selects the song that was below it in the available list', () => {
  const d = openDialog(SONGS, ['a.mp3']);
  assert.deepEqual(paths(d.avail), ['b.mp3', 'c.mp3', 'd.mp3', 'e.mp3', 'f.mp3']);
  d.avail.pick(1);                                     // c
  d.btn('pl-add').click();
  assert.deepEqual(d.X.music.playlist, ['a.mp3', 'c.mp3'], 'added at the end');
  assert.equal(d.avail.selectedText, 'd.mp3');
  d.btn('pl-add').click();                             // adding again takes d, then selects e
  assert.deepEqual(d.X.music.playlist, ['a.mp3', 'c.mp3', 'd.mp3']);
  assert.equal(d.avail.selectedText, 'e.mp3');
  d.avail.pick(2);                                     // f, the last one: the song above it is selected
  d.btn('pl-add').click();
  assert.equal(d.avail.selectedText, 'e.mp3');
  assert.equal(d.btn('pl-add').disabled, false);
});

Deno.test('playlist dialog: removing a song selects the song that was below it in the playlist', () => {
  const d = openDialog(SONGS, ['a.mp3', 'b.mp3', 'c.mp3', 'd.mp3']);
  d.list.pick(1);                                      // b
  d.btn('pl-remove').click();
  assert.deepEqual(d.X.music.playlist, ['a.mp3', 'c.mp3', 'd.mp3']);
  assert.equal(d.list.selectedText, 'c.mp3');
  assert.equal(d.avail.selectedText, 'b.mp3', 'the removed song is selected in the available list');
  assert.deepEqual(paths(d.avail), ['b.mp3', 'e.mp3', 'f.mp3'], 'in its sorted place');
  d.list.pick(2);                                      // d, the last one: the new last song is selected
  d.btn('pl-remove').click();
  assert.deepEqual(d.X.music.playlist, ['a.mp3', 'c.mp3']);
  assert.equal(d.list.selectedText, 'c.mp3');
});

Deno.test('playlist dialog: Move up / Move down keep the moved song selected', () => {
  const d = openDialog(SONGS, ['a.mp3', 'b.mp3', 'c.mp3']);
  d.list.pick(2);
  d.btn('pl-up').click();
  assert.deepEqual(d.X.music.playlist, ['a.mp3', 'c.mp3', 'b.mp3']);
  assert.equal(d.list.selectedText, 'c.mp3');
  d.btn('pl-up').click();
  assert.deepEqual(d.X.music.playlist, ['c.mp3', 'a.mp3', 'b.mp3']);
  assert.equal(d.btn('pl-up').disabled, true, 'already at the top');
  d.btn('pl-down').click();
  assert.deepEqual(d.X.music.playlist, ['a.mp3', 'c.mp3', 'b.mp3']);
  assert.equal(d.list.selectedText, 'c.mp3');
});

Deno.test('playlist dialog: Add all appends every available song in the listed order; Remove all empties the playlist', () => {
  const d = openDialog(SONGS, ['d.mp3', 'b.mp3']);
  assert.equal(d.btn('pl-add-all').disabled, false);
  d.list.pick(1);
  d.btn('pl-add-all').click();
  assert.deepEqual(d.X.music.playlist, ['d.mp3', 'b.mp3', 'a.mp3', 'c.mp3', 'e.mp3', 'f.mp3']);
  assert.deepEqual(paths(d.avail), []);
  assert.equal(d.list.selectedText, 'b.mp3', 'the playlist selection stays');
  assert.equal(d.btn('pl-add-all').disabled, true, 'nothing left to add');
  assert.equal(d.btn('pl-add').disabled, true);

  d.btn('pl-remove-all').click();
  assert.deepEqual(d.X.music.playlist, []);
  assert.deepEqual(paths(d.avail), SONGS, 'all back in sorted order');
  assert.equal(d.btn('pl-remove-all').disabled, true, 'nothing left to remove');
  assert.equal(d.btn('pl-remove').disabled, true);
  assert.equal(d.btn('pl-add-all').disabled, false);
});
