// A MEMBER CAN EDIT, RENAME AND REMOVE THE TAGS ON AN EXISTING BOOKMARK (owner-approved 2026-12-06).
// Run: node --test scripts/edit-remove-bookmark-tags.test.mjs
//
// Point-of-use (CLAUDE.md rules 1/3): the real CommentaryPanel (app/screens-read.jsx), the real CollectionView
// (app/screens-library.jsx) and the real shared BookmarkTagEditor + TagFilterMenu (app/ui.jsx) are compiled and DRAWN
// through the mini React; the tests tap what a member taps and read the captured ctx.setBookmarkTags calls and the
// drawn tree. Nothing matches text in app/*.jsx. These prove the WIRING to the one existing persistence method
// (the right key and the right array reach ctx.setBookmarkTags). The harness mirrors setBookmarkTags
// (app/app.jsx), so they do NOT re-prove localStorage persistence.
//
// Users of what changed (rule 2): ctx.setBookmarkTags is CALLED, not changed; its existing callers are
// ReadScreen create picker, screens-today VOTD heart (x2) and the-verse-heart test stub. New callers:
// CommentaryPanel (rendered by ReadScreen mobile and app.jsx desktop dock) and Library CollectionView
// (rendered by app.jsx). BookmarkTagEditor (new, ui.jsx) has exactly those two callers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, find, texts, reads } from './render-jsx-screen.mjs';

const BOOKS = { 1: 'Genesis', 19: 'Psalms', 43: 'John' };
function ui(React, Icon) {
  return loadScreen('app/ui.jsx', ['TagFilterMenu', 'BookmarkTagEditor'], {
    React, window: {}, Icon, document: { addEventListener() {}, removeEventListener() {} }, PhoneFrame: () => null,
    localStorage: { getItem: () => null, setItem() {} }, setTimeout, clearTimeout, navigator: {},
  });
}
// mirror of app.jsx setBookmarkTags (guarded by `if (existing)`), capturing every call
function mkCtx(items, calls) {
  return {
    notes: {}, version: 'kjv', bookmarks: items.filter(b => !b.refs).map(b => b.ref), bookmarkItems: items,
    get allBookmarkTags() { return [...new Set(items.flatMap(b => b.tags || []))].sort(); },
    setBookmarkTags: (ref, tags) => { calls.set.push([ref, [...tags]]); const it = items.find(b => b.ref === ref || b.id === ref); if (it) it.tags = tags.filter(Boolean); },
    toast() {}, setNote() {}, gotoRef() {},
    toggleBookmark: (k) => calls.removed.push(k), removePassageBookmark: (k) => calls.removed.push(k),
  };
}
function study(items) {
  const { React, draw } = miniReact();
  const calls = { set: [], removed: [] };
  const Icon = ({ name }) => React.createElement('i', { 'data-icon': name });
  const Bible = { parseRef: () => null, refKey: (l, v) => l.book + '.' + l.chap + '.' + v, refLabel: (l, v) => BOOKS[l.book] + ' ' + l.chap + ':' + v, getCommentary: () => [], getCrossRefs: () => ({}), subscribe: () => () => {} };
  const { TagFilterMenu, BookmarkTagEditor } = ui(React, Icon);
  const mod = loadScreen('app/screens-read.jsx', ['CommentaryPanel'], {
    React, Bible, window: { Bible, sanitizeHtml: (x) => x }, Icon, TagFilterMenu, BookmarkTagEditor,
    IconBtn: () => null, BottomSheet: () => null, Btn: () => null, Empty: () => null, Pill: () => null, Chip: () => null,
    setTimeout: () => 0, clearTimeout() {},
  });
  const ctx = mkCtx(items, calls);
  const props = { loc: { book: 1, chap: 1 }, label: 'Genesis 1', open: true, onClose() {}, ctx, docked: true };
  const redraw = () => draw(mod.CommentaryPanel, props);
  find(redraw(), n => n.type === 'button' && n.props['data-tab'] === 'bookmarks')[0].props.onClick();
  return { calls, redraw, ctx };
}
function library(items) {
  const { React, draw } = miniReact();
  const calls = { set: [], removed: [] };
  const Stub = (name) => (props) => ({ type: name, props, children: props && props.children });
  const Icon = ({ name }) => React.createElement('i', { 'data-icon': name });
  const { TagFilterMenu, BookmarkTagEditor } = ui(React, Icon);
  const { CollectionView } = loadScreen('app/screens-library.jsx', ['CollectionView'], {
    React, window: { MyData: { list: () => items, on: () => () => {}, remove() {}, setVisibility() {}, put() {} }, TrinityData: { COLLECTION_ITEMS: {} }, verseRefLabel: (r) => r },
    document: { addEventListener() {}, removeEventListener() {} },
    Icon, IconBtn: Stub('IconBtn'), Spinner: Stub('Spinner'), ScreenScroll: (p) => p.children,
    Overlay: ({ children }) => React.createElement('div', {}, children),
    BottomSheet: ({ open, children }) => open ? React.createElement('div', {}, children) : null,
    safeCssColor: (c) => c || 'var(--clay)', TagFilterMenu, BookmarkTagEditor,
  });
  const ctx = mkCtx(items, calls); ctx.openReader = () => {};
  const props = { coll: { id: 'bookmarks', name: 'Bookmarks', icon: 'bookmark' }, open: true, onClose() {}, ctx };
  return { calls, redraw: () => draw(CollectionView, props) };
}
const q = (t, attr, val) => find(t, n => n.props && (val === undefined ? n.props[attr] !== undefined : n.props[attr] === val));
const one = (t, attr, val) => q(t, attr, val)[0];
const editBtn = (t, key) => find(t, n => n.type === 'button' && n.props['data-bookmark-edit-tags'] === key)[0];
const tagsShown = (t, key) => find(find(t, n => n.props && n.props['data-bookmark'] === key)[0], n => n.props && n.props['data-bookmark-tag']).map(n => n.props['data-bookmark-tag']);
const type = (t, v) => { const i = one(t, 'data-edit-tag-input'); i.props.onChange({ target: { value: v } }); };
const fixture = () => [
  { id: '43.3.16', ref: '43.3.16', tags: ['hope', 'sermon'] },
  { id: '1.1.3', ref: '1.1.3', tags: ['creation'] },
  { id: 'p:19.23.1+19.23.2', ref: '19.23.1', refs: ['19.23.1', '19.23.2'], rangeLabel: 'Psalms 23:1-2', tags: ['study'] },
];

test('edit control: every bookmark row in the Study panel has an Edit tags button (fails if it is removed from the screen)', () => {
  const s = study(fixture());
  const t = s.redraw();
  const rows = find(t, n => n.props && n.props['data-bookmark']);
  assert.equal(rows.length, 3);
  rows.forEach(r => assert.equal(find(r, n => n.type === 'button' && n.props['data-bookmark-edit-tags'] === r.props['data-bookmark']).length, 1, 'row without an edit control: ' + r.props['data-bookmark']));
  assert.equal(q(t, 'data-edit-tags-done').length, 0, 'editor must be closed until the pen is tapped');
});

test('remove a tag: the picker opens pre-filled, tapping a tag then Done hands setBookmarkTags the key and the array without it', () => {
  const s = study(fixture());
  editBtn(s.redraw(), '43.3.16').props.onClick();
  let t = s.redraw();
  assert.deepEqual(q(t, 'data-edit-tag').map(n => n.props['data-edit-tag']), ['hope', 'sermon']);
  one(t, 'data-edit-tag', 'hope').props.onClick();
  one(s.redraw(), 'data-edit-tags-done').props.onClick();
  assert.deepEqual(s.calls.set, [['43.3.16', ['sermon']]]);
  t = s.redraw();
  assert.deepEqual(tagsShown(t, '43.3.16'), ['sermon']);
  assert.equal(q(t, 'data-edit-tags-done').length, 0, 'editor must close on Done');
});

test('add a new tag: typed text is lower-cased and appended; a duplicate is not added twice', () => {
  const s = study(fixture());
  editBtn(s.redraw(), '43.3.16').props.onClick();
  type(s.redraw(), '  Grace ');
  one(s.redraw(), 'data-edit-tag-add').props.onClick();
  type(s.redraw(), 'hope');
  one(s.redraw(), 'data-edit-tag-add').props.onClick();
  one(s.redraw(), 'data-edit-tags-done').props.onClick();
  assert.deepEqual(s.calls.set, [['43.3.16', ['hope', 'sermon', 'grace']]]);
  assert.deepEqual(tagsShown(s.redraw(), '43.3.16'), ['hope', 'sermon', 'grace']);
});

test('add an existing tag via its chip: another bookmark\'s tag is offered and joins the array', () => {
  const s = study(fixture());
  editBtn(s.redraw(), '43.3.16').props.onClick();
  const t = s.redraw();
  assert.ok(one(t, 'data-edit-tag-offer', 'creation'), 'the other bookmark\'s tag is not offered');
  assert.equal(q(t, 'data-edit-tag-offer', 'hope').length, 0, 'a tag already on this bookmark must not be offered again');
  one(t, 'data-edit-tag-offer', 'creation').props.onClick();
  one(s.redraw(), 'data-edit-tags-done').props.onClick();
  assert.deepEqual(s.calls.set, [['43.3.16', ['hope', 'sermon', 'creation']]]);
});

test('rename a tag in place: the pen on a tag loads its text, Save swaps it where it stood, and only THIS bookmark changes', () => {
  const s = study(fixture());
  editBtn(s.redraw(), '43.3.16').props.onClick();
  one(s.redraw(), 'data-edit-tag-rename', 'hope').props.onClick();
  const t = s.redraw();
  assert.equal(one(t, 'data-edit-tag-input').props.value, 'hope', 'rename must start from the old text');
  type(t, 'Faith');
  one(s.redraw(), 'data-edit-tag-add').props.onClick();
  one(s.redraw(), 'data-edit-tags-done').props.onClick();
  assert.deepEqual(s.calls.set, [['43.3.16', ['faith', 'sermon']]], 'renamed in the same position, nothing added or lost');
  assert.deepEqual(tagsShown(s.redraw(), '1.1.3'), ['creation'], 'another bookmark must be untouched (per-bookmark, not global)');
});

test('rename onto a tag the bookmark already has merges the two rather than doubling it', () => {
  const s = study(fixture());
  editBtn(s.redraw(), '43.3.16').props.onClick();
  one(s.redraw(), 'data-edit-tag-rename', 'hope').props.onClick();
  type(s.redraw(), 'sermon');
  one(s.redraw(), 'data-edit-tag-add').props.onClick();
  one(s.redraw(), 'data-edit-tags-done').props.onClick();
  assert.deepEqual(s.calls.set, [['43.3.16', ['sermon']]]);
});

test('passage bookmark: edits are keyed by its p: id, not its first verse', () => {
  const s = study(fixture());
  editBtn(s.redraw(), 'p:19.23.1+19.23.2').props.onClick();
  one(s.redraw(), 'data-edit-tag', 'study').props.onClick();
  one(s.redraw(), 'data-edit-tags-done').props.onClick();
  assert.deepEqual(s.calls.set, [['p:19.23.1+19.23.2', []]]);
});

test('clearing every tag leaves the bookmark in the list and removes nothing', () => {
  const s = study(fixture());
  editBtn(s.redraw(), '43.3.16').props.onClick();
  one(s.redraw(), 'data-edit-tag', 'hope').props.onClick();
  one(s.redraw(), 'data-edit-tag', 'sermon').props.onClick();
  one(s.redraw(), 'data-edit-tags-done').props.onClick();
  assert.deepEqual(s.calls.set, [['43.3.16', []]]);
  assert.deepEqual(s.calls.removed, [], 'clearing tags must not remove the bookmark');
  const t = s.redraw();
  assert.equal(find(t, n => n.props && n.props['data-bookmark'] === '43.3.16').length, 1);
  assert.deepEqual(tagsShown(t, '43.3.16'), []);
});

test('legacy bookmark with no stored item shows no edit control (setBookmarkTags would silently do nothing)', () => {
  const s = study([]);
  s.ctx.bookmarks = ['43.3.16'];
  const t = s.redraw();
  assert.equal(find(t, n => n.props && n.props['data-bookmark'] === '43.3.16').length, 1, 'control: the fallback row is still listed');
  assert.equal(q(t, 'data-bookmark-edit-tags').length, 0);
});

test('Library > Bookmarks: each card has an edit control and Done reaches setBookmarkTags (single by key, passage by p: id)', () => {
  const lib = library(fixture());
  let t = lib.redraw();
  assert.equal(q(t, 'data-bookmark-edit-tags').length, 3, 'a Library card without an edit control');
  one(t, 'data-bookmark-edit-tags', '43.3.16').props.onClick();
  t = lib.redraw();
  assert.deepEqual(q(t, 'data-edit-tag').map(n => n.props['data-edit-tag']), ['hope', 'sermon']);
  one(t, 'data-edit-tag', 'hope').props.onClick();
  type(lib.redraw(), 'Joy');
  one(lib.redraw(), 'data-edit-tag-add').props.onClick();
  one(lib.redraw(), 'data-edit-tags-done').props.onClick();
  assert.deepEqual(lib.calls.set, [['43.3.16', ['sermon', 'joy']]]);
  one(lib.redraw(), 'data-bookmark-edit-tags', 'p:19.23.1+19.23.2').props.onClick();
  one(lib.redraw(), 'data-edit-tag', 'study').props.onClick();
  one(lib.redraw(), 'data-edit-tags-done').props.onClick();
  assert.deepEqual(lib.calls.set[1], ['p:19.23.1+19.23.2', []]);
  assert.equal(q(lib.redraw(), 'data-edit-tags-done').length, 0);
});
