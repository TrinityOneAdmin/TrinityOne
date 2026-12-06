// A MEMBER CAN RENAME OR DELETE A TAG ACROSS EVERY BOOKMARK (owner-approved 2026-12-06), from Library > Bookmarks > "Manage tags".
// Run: node --test scripts/manage-tags-globally.test.mjs
//
// Point-of-use (CLAUDE.md rules 1/3): the real CollectionView (app/screens-library.jsx) is drawn through the mini React; the
// tests tap "Manage tags", Rename, Delete exactly as a member does. The ctx methods under test are the REAL ones: the
// helper retagBookmarks() is lifted out of app/app.jsx between its BEGIN/END markers and EXECUTED (not text-matched)
// against an in-memory MyData stub whose put() replaces a document by id, so persistence semantics are proven, and ctx
// here is built by calling that lifted function the same way app.jsx's renameBookmarkTag/deleteBookmarkTag do.
// The two one-line ctx wrappers in app.jsx are exercised only through that mirror; their wiring is not separately proven.
//
// Users of what changed (rule 2): ctx.renameBookmarkTag / ctx.deleteBookmarkTag are NEW; their only caller is
// CollectionView (Library bookmarks). retagBookmarks (new, app.jsx) has only those two ctx callers. Shared code touched:
// CollectionView (screens-library.jsx; rendered by app.jsx for every Library collection, new code is all behind isBookmarks).
// ctx.setBookmarkTags and BookmarkTagEditor are untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadScreen, miniReact, find } from './render-jsx-screen.mjs';

const src = readFileSync(new URL('../app/app.jsx', import.meta.url), 'utf8');
const a = src.indexOf('// BEGIN global-bookmark-tags'), b = src.indexOf('// END global-bookmark-tags');
assert.ok(a >= 0 && b > a, 'helper markers missing: re-anchor');
const retagBookmarks = new Function(src.slice(a, b) + '\nreturn retagBookmarks;')();

function mkMD(items) {
  return {
    list: () => items.slice(), on: () => () => {}, remove() {}, setVisibility() {},
    put: (_k, doc) => { const i = items.findIndex(x => x.id === doc.id); if (i >= 0) items[i] = doc; else items.push(doc); },
  };
}
function ui(React, Icon) {
  return loadScreen('app/ui.jsx', ['TagFilterMenu', 'BookmarkTagEditor'], {
    React, window: {}, Icon, document: { addEventListener() {}, removeEventListener() {} }, PhoneFrame: () => null,
    localStorage: { getItem: () => null, setItem() {} }, setTimeout, clearTimeout, navigator: {},
  });
}
function library(items) {
  const { React, draw } = miniReact();
  const calls = { rename: [], del: [] };
  const MD = mkMD(items);
  const Stub = (name) => (props) => ({ type: name, props, children: props && props.children });
  const Icon = ({ name }) => React.createElement('i', { 'data-icon': name });
  const { TagFilterMenu, BookmarkTagEditor } = ui(React, Icon);
  const { CollectionView } = loadScreen('app/screens-library.jsx', ['CollectionView'], {
    React, window: { MyData: MD, TrinityData: { COLLECTION_ITEMS: {} }, verseRefLabel: (r) => r },
    document: { addEventListener() {}, removeEventListener() {} },
    Icon, IconBtn: Stub('IconBtn'), Spinner: Stub('Spinner'), ScreenScroll: (p) => p.children,
    Overlay: ({ children }) => React.createElement('div', {}, children),
    BottomSheet: ({ open, children }) => open ? React.createElement('div', {}, children) : null,
    safeCssColor: (c) => c || 'var(--clay)', TagFilterMenu, BookmarkTagEditor,
  });
  const ctx = {
    notes: {}, version: 'kjv', bookmarks: [], toast() {}, setNote() {}, gotoRef() {}, openReader() {}, setBookmarkTags() {},
    get allBookmarkTags() { return [...new Set(MD.list().flatMap(x => x.tags || []))].sort(); },
    renameBookmarkTag: (o, n) => { calls.rename.push([o, n]); return retagBookmarks(MD, o, n); },
    deleteBookmarkTag: (t) => { calls.del.push(t); return retagBookmarks(MD, t, null); },
  };
  const props = { coll: { id: 'bookmarks', name: 'Bookmarks', icon: 'bookmark' }, open: true, onClose() {}, ctx };
  return { calls, redraw: () => draw(CollectionView, props) };
}
const q = (t, attr, val) => find(t, n => n.props && (val === undefined ? n.props[attr] !== undefined : n.props[attr] === val));
const one = (t, attr, val) => q(t, attr, val)[0];
const fixture = () => [
  { id: '43.3.16', ref: '43.3.16', tags: ['hope', 'sermon'] },
  { id: '1.1.3', ref: '1.1.3', tags: ['hope', 'creation'] },
  { id: '19.23.1', ref: '19.23.1', tags: ['sermon', 'hope', 'psalm'] },
  { id: '40.1.1', ref: '40.1.1' },
];
const tagsOf = (items, id) => (items.find(x => x.id === id).tags || []);
const open = (L) => { one(L.redraw(), 'data-manage-tags').props.onClick(); return L.redraw(); };

test('Manage tags control is on the Library bookmarks screen, opens a sheet listing every tag in use (fails if removed)', () => {
  const L = library(fixture());
  let t = L.redraw();
  assert.equal(q(t, 'data-manage-tags').length, 1);
  assert.equal(q(t, 'data-manage-tags-sheet').length, 0, 'closed until tapped');
  t = open(L);
  assert.equal(q(t, 'data-manage-tags-sheet').length, 1);
  assert.deepEqual(q(t, 'data-mgr-tag-row').map(n => n.props['data-mgr-tag-row']), ['creation', 'hope', 'psalm', 'sermon']);
});

test('rename: Rename then Save calls ctx.renameBookmarkTag(old,new) and EVERY bookmark with the old tag now has the new one, none the old', () => {
  const items = fixture(); const L = library(items);
  open(L);
  one(L.redraw(), 'data-mgr-tag-rename', 'hope').props.onClick();
  one(L.redraw(), 'data-mgr-tag-input').props.onChange({ target: { value: '  Faith ' } });
  one(L.redraw(), 'data-mgr-tag-save', 'hope').props.onClick();
  assert.deepEqual(L.calls.rename, [['hope', 'faith']]);
  assert.deepEqual(tagsOf(items, '43.3.16'), ['faith', 'sermon']);
  assert.deepEqual(tagsOf(items, '1.1.3'), ['faith', 'creation']);
  assert.deepEqual(tagsOf(items, '19.23.1'), ['sermon', 'faith', 'psalm']);
  assert.ok(items.every(x => !(x.tags || []).includes('hope')));
  assert.equal(items.length, 4);
  assert.deepEqual(q(L.redraw(), 'data-mgr-tag-row').map(n => n.props['data-mgr-tag-row']), ['creation', 'faith', 'psalm', 'sermon']);
});

test('rename onto an existing tag merges: no bookmark ends with the tag twice, and one carrying both keeps one', () => {
  const items = fixture(); const L = library(items);
  open(L);
  one(L.redraw(), 'data-mgr-tag-rename', 'hope').props.onClick();
  one(L.redraw(), 'data-mgr-tag-input').props.onChange({ target: { value: 'sermon' } });
  one(L.redraw(), 'data-mgr-tag-save', 'hope').props.onClick();
  assert.deepEqual(tagsOf(items, '43.3.16'), ['sermon']);
  assert.deepEqual(tagsOf(items, '1.1.3'), ['sermon', 'creation']);
  assert.deepEqual(tagsOf(items, '19.23.1'), ['sermon', 'psalm']);
  items.forEach(x => assert.equal((x.tags || []).length, new Set(x.tags || []).size));
});

test('delete: the first tap only asks; Cancel changes nothing; confirming removes the tag from every bookmark and keeps the bookmarks', () => {
  const items = fixture(); const L = library(items);
  open(L);
  one(L.redraw(), 'data-mgr-tag-delete', 'hope').props.onClick();
  assert.deepEqual(L.calls.del, [], 'a single tap must not delete');
  one(L.redraw(), 'data-mgr-tag-cancel', 'hope').props.onClick();
  assert.deepEqual(L.calls.del, []);
  assert.equal(q(L.redraw(), 'data-mgr-tag-confirm-delete').length, 0);
  one(L.redraw(), 'data-mgr-tag-delete', 'hope').props.onClick();
  one(L.redraw(), 'data-mgr-tag-confirm-delete', 'hope').props.onClick();
  assert.deepEqual(L.calls.del, ['hope']);
  assert.equal(items.length, 4, 'bookmarks stay');
  assert.deepEqual(tagsOf(items, '43.3.16'), ['sermon']);
  assert.deepEqual(tagsOf(items, '1.1.3'), ['creation']);
  assert.deepEqual(tagsOf(items, '19.23.1'), ['sermon', 'psalm']);
  assert.ok(items.every(x => !(x.tags || []).includes('hope')));
});

test('safe no-ops: empty, unchanged and unknown tags write nothing', () => {
  const items = fixture(); const before = JSON.stringify(items);
  const MD = mkMD(items);
  assert.equal(retagBookmarks(MD, 'hope', ''), 0);
  assert.equal(retagBookmarks(MD, 'hope', '   '), 0);
  assert.equal(retagBookmarks(MD, 'hope', 'hope'), 0);
  assert.equal(retagBookmarks(MD, '', 'x'), 0);
  assert.equal(retagBookmarks(MD, 'nope', 'x'), 0);
  assert.equal(retagBookmarks(MD, 'nope', null), 0);
  assert.equal(JSON.stringify(items), before);
});
