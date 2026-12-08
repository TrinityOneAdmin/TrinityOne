// TWO STORY COLLECTIONS COEXIST, EACH ON ITS OWN STABLE RESERVED BOOK.
// Run: node --test scripts/story-collection-two-collections.test.mjs
//
// Before: loadStoryCollection hard-coded book 1001, so a second collection collided with the first. Now each
// collection gets the lowest free number >= 1001 and the number is pinned in its install record so a reboot
// hands the SAME number back (loc and bookmarks store book numbers). Drives the real engine.js in a vm through
// the public install + read API (no text matching in engine.js / app/*.jsx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readyPhone, phone, newStores } from './install-bible-harness.mjs';

const A = new TextEncoder().encode(JSON.stringify({ id:'kA', kind:'story-collection', name:'Kids A', verse:false, stories:[{title:'A-one',refs:[],body:['a1 para','a1 para2']},{title:'A-two',refs:[],body:['a2 para']}] }));
const B = new TextEncoder().encode(JSON.stringify({ id:'kB', kind:'story-collection', name:'Kids B', verse:false, stories:[{title:'B-one',refs:[],body:['b1 para']},{title:'B-two',refs:[],body:['b2 para']},{title:'B-three',refs:[],body:['b3 para']}] }));

async function installBoth(p) {
  const ra = await p.Bible.installFromBytes(A, 'ka.json');
  const rb = await p.Bible.installFromBytes(B, 'kb.json');
  assert.equal(ra.kind, 'story', JSON.stringify(ra));
  assert.equal(rb.kind, 'story', JSON.stringify(rb));
  return { abbrA: ra.abbr, abbrB: rb.abbr, bookA: p.Bible.books(ra.abbr)[0], bookB: p.Bible.books(rb.abbr)[0] };
}

test('T1 — two collections get distinct reserved books, each reads its own stories and names', async () => {
  const p = await readyPhone();
  const { abbrA, abbrB, bookA, bookB } = await installBoth(p);
  assert.notEqual(bookA, bookB, 'both collections claimed the same book');
  assert.ok(bookA >= 1001 && bookB >= 1001, `books ${bookA}/${bookB} must be >= 1001`);
  assert.deepEqual([bookA, bookB], [1001, 1002]);

  assert.equal(p.Bible.getVerses(bookA, 1, abbrA).length, 2);
  assert.equal(p.Bible.getVerses(bookB, 2, abbrB)[0].text, 'b2 para');
  assert.equal(p.Bible.getVerses(bookA, 1, abbrB).length, 0, "B's src must not answer for A's book");

  assert.equal(p.Bible.bookName(bookA, abbrB), 'Kids A');
  assert.equal(p.Bible.bookName(bookB, abbrA), 'Kids B');
  assert.equal(p.Bible.maxChapter(bookB, abbrB), 3);
});

test('T2 — REBOOT: both come back on the SAME book numbers and still read', async () => {
  const state = newStores();
  const p1 = phone({ state });
  await p1.boot();
  const first = await installBoth(p1);

  const p2 = phone({ state });
  await p2.boot();
  for (let t = 0; t < 2000 && p2.Bible.versions().filter(v => v.kind === 'story').length < 2; t += 25) await new Promise(r => setTimeout(r, 25));
  const stories = p2.Bible.versions().filter(v => v.kind === 'story');
  assert.equal(stories.length, 2, 'both collections must be restored as stories');
  const byName = Object.fromEntries(stories.map(v => [v.name, v.abbr]));
  const a2 = byName['Kids A'], b2 = byName['Kids B'];
  assert.ok(a2 && b2, 'restored names');
  assert.equal(p2.Bible.books(a2)[0], first.bookA, 'A moved books across reboot');
  assert.equal(p2.Bible.books(b2)[0], first.bookB, 'B moved books across reboot');
  assert.equal(p2.Bible.getVerses(first.bookA, 1, a2).length, 2);
  assert.equal(p2.Bible.getVerses(first.bookB, 2, b2)[0].text, 'b2 para');
});

// F1 GUARD: a CATALOGUE story (installModule) re-installed — a republish, or a re-tapped Install — must keep its
// reserved book. The bug: installModule's story branch didn't pass the record's storyBook, so the allocator saw
// the old number as "taken" and MOVED the collection to a new book, orphaning every loc/bookmark on it. Fails if
// installModule stops preserving the existing record's storyBook.
test('T3 — re-installing a catalogue story keeps its reserved book, across reinstall AND reboot (F1)', async () => {
  const X = new TextEncoder().encode(JSON.stringify({ id:'kx', kind:'story-collection', name:'Kids X', verse:false, stories:[{title:'x1',refs:[],body:['x1 para']},{title:'x2',refs:[],body:['x2 para']}] }));
  const item = { url:'modules/kx.json', id:'kx', abbr:'kx', name:'Kids X', kind:'story-collection', format:'JSON', category:'bibles' };
  const state = newStores();
  const p1 = phone({ state, hosted: { 'modules/kx.json': X } });
  await p1.boot();
  await p1.Bible.installModule(item);
  const book1 = p1.Bible.books('kx')[0];
  assert.ok(book1 >= 1001, `installed on a reserved book, got ${book1}`);
  await p1.Bible.installModule(item);                 // republish / re-tap Install for the same url
  assert.equal(p1.Bible.books('kx')[0], book1, 're-install MOVED the reserved book (F1)');

  const p2 = phone({ state, hosted: { 'modules/kx.json': X } });
  await p2.boot();
  for (let t = 0; t < 2000 && !p2.Bible.versions().some(v => v.kind === 'story'); t += 25) await new Promise(r => setTimeout(r, 25));
  const sv = p2.Bible.versions().find(v => v.kind === 'story');
  assert.ok(sv, 'catalogue story restored after reboot');
  assert.equal(p2.Bible.books(sv.abbr)[0], book1, 'reserved book moved across reboot after reinstall');
});
