// VERSE REFERENCES IN COMMENTARY PROSE ARE TAPPABLE — preview the verse, then "Open in reader".
// Run: node --test scripts/a-reference-in-a-commentary-opens-that-verse.test.mjs
// Commentary refs are plain text (sanitizeHtml drops <a>); CommentaryPanel now wraps them after sanitising.
// Rule 3: nothing here matches text in app/*.jsx. The helper is the real compiled one, the panel is the real
// panel, the tap is a real handler call, and parseRef/BOOK_NAMES are lifted from engine.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { find, button, reads } from './render-jsx-screen.mjs';
import { panel } from './commentary-panel-fixture.mjs';

const ONE = [{ abbr: 'MHC', name: 'Matthew Henry', license: '', rows: [{ v: 16, html: '<p class="x">See John 3:16 and cf. v17, but not verse 18 or chapter 3 verse 5.</p>' }] }];
const LIST = [{ abbr: 'MHC', name: 'Matthew Henry' }];

test('1. unit: linkifyCommentaryRefs wraps John 3:16 and v16, keeps markup intact, skips bare "verse 16"', () => {
  const { linkify } = panel({ commentary: ONE, commList: LIST });
  const out = linkify('<p class="a">See John 3:16 and v16.</p><span data-s="G25">love</span>', 43, 3);
  assert.match(out, /<span class="comm-ref" data-ref="John 3:16">John 3:16<\/span>/);
  assert.match(out, /<span class="comm-ref" data-ref="John 3:16">v16<\/span>/, 'same-chapter v16 should resolve against the panel chapter');
  assert.ok(out.startsWith('<p class="a">'), 'a tag piece was altered');
  assert.ok(out.includes('<span data-s="G25">love</span>'), 'a data-s span was altered');
  const bare = linkify('<p>chapter 3 verse 16 and the verse 16</p>', 43, 3);
  assert.equal(bare, '<p>chapter 3 verse 16 and the verse 16</p>', 'bare "verse 16" must not be linked');
  assert.equal(linkify('<p>Hobbiton 3:16</p>', 43, 3), '<p>Hobbiton 3:16</p>');
  assert.match(linkify('<p>1 John 4:8-10 and Psalm 23</p>', 43, 3), /data-ref="1 John 4:8-10">1 John 4:8-10<\/span>.*data-ref="Psalms 23">Psalm 23</s);
  assert.equal(linkify('<p>v16</p>', 'John', 3), '<p>v16</p>', 'a non-numeric panel location must not mint a ref');
});

test('2. POINT OF USE: the rendered commentary body carries the linked refs', () => {
  const { tree } = panel({ commentary: ONE, commList: LIST });
  const body = find(tree, n => n.props && n.props.className === 'commentary-body');
  assert.equal(body.length, 1, 'no .commentary-body on the screen');
  const html = body[0].props.dangerouslySetInnerHTML.__html;
  assert.ok(html.includes('data-ref="John 3:16"'), html);
  assert.ok(html.includes('data-ref="John 3:17"'), 'cf. v17 not resolved against the panel chapter: ' + html);
  assert.ok(!html.includes('data-ref="John 3:18"') && !html.includes('John 3:5'), 'bare "verse N" was linked: ' + html);
});

test('3. POINT OF USE: tapping a linked ref PREVIEWS the verse, then Open in reader calls gotoRef', () => {
  const { tree, render, gotoCalls } = panel({ commentary: ONE, commList: LIST, verseText: { '43.3': [{ v: 16, text: 'For God so loved the world.' }] } });
  const body = find(tree, n => n.props && n.props.className === 'commentary-body')[0];
  const target = { closest: sel => (sel === '[data-ref]' ? { getAttribute: a => (a === 'data-ref' ? 'John 3:16' : null) } : null) };
  let prevented = 0;
  body.props.onClick({ target, preventDefault() { prevented++; }, stopPropagation() {} });
  const after = render();
  assert.deepEqual(gotoCalls, [], 'tapping navigated immediately instead of previewing');
  assert.match(reads(after), /For God so loved the world/, 'preview did not show the verse');
  const go = button(after, 'Open in reader');
  assert.equal(go.length, 1);
  go[0].props.onClick();
  assert.deepEqual(gotoCalls, [{ book: 43, chap: 3, verse: 16 }]);
  // a tap on plain text (no data-ref ancestor) does nothing
  body.props.onClick({ target: { closest: () => null }, preventDefault() {}, stopPropagation() {} });
});

const refs = out => [...out.matchAll(/<span class="comm-ref" data-ref="([^"]+)">([^<]*)<\/span>/g)].map(m => [m[1], m[2]]);

test('4. unit: ABBREVIATED book names link with the canonical data-ref; ambiguous / non-book tokens do not', () => {
  const { linkify } = panel({ commentary: ONE, commList: LIST });
  const run = t => refs(linkify('<p>' + t + '</p>', 43, 3));
  assert.deepEqual(run('See Gen. 1:1.'), [['Genesis 1:1', 'Gen. 1:1']]);
  assert.deepEqual(run('cf. Rom 8:1'), [['Romans 8:1', 'Rom 8:1']]);
  assert.deepEqual(run('and 1 Cor. 13:4'), [['1 Corinthians 13:4', '1 Cor. 13:4']]);
  assert.deepEqual(run('and 1Cor 13:4-7'), [['1 Corinthians 13:4-7', '1Cor 13:4-7']]);
  assert.deepEqual(run('Neh. 2:19'), [['Nehemiah 2:19', 'Neh. 2:19']]);
  assert.deepEqual(run('Isa. 40'), [['Isaiah 40', 'Isa. 40']]);
  assert.deepEqual(run('Matt. 5'), [['Matthew 5', 'Matt. 5']]);
  // ambiguous prefixes are skipped, never guessed
  assert.deepEqual(run('Phil. 1:1'), [], 'Phil. is Philippians AND Philemon');
  assert.deepEqual(run('Jud. 3'), [], 'Jud. is Judges AND Jude');
  // numbered prefix must be a numbered book; unnumbered token must not hit a numbered book
  assert.deepEqual(run('Cor. 13:4'), []);
  assert.deepEqual(run('3 Cor. 4'), []);
  // not references at all
  assert.deepEqual(run('Fig. 3'), []);
  assert.deepEqual(run('No. 5'), []);
  assert.deepEqual(run('p. 12'), []);
  assert.deepEqual(run('Mt. 5 and Is. 5 and Ex. 3'), [], 'tokens under 3 letters are never linked');
  assert.deepEqual(run('the verses 5:5 and 5'), []);
  assert.deepEqual(run('Hobbiton 3:16'), []);
  assert.equal(linkify('<p>Fig. 3, No. 5</p>', 43, 3), '<p>Fig. 3, No. 5</p>');
  // existing forms still link
  assert.deepEqual(run('John 3:16 and v16'), [['John 3:16', 'John 3:16'], ['John 3:16', 'v16']]);
  assert.deepEqual(run('Gen. 1:1 and John 3:16'), [['Genesis 1:1', 'Gen. 1:1'], ['John 3:16', 'John 3:16']]);
});

test('5. POINT OF USE: the rendered commentary body links an abbreviated reference', () => {
  const rows = [{ v: 16, html: '<p>Compare Gen. 1:1 and 1 Cor. 13:4, not Phil. 1:1 or Fig. 3.</p>' }];
  const { tree } = panel({ commentary: [{ abbr: 'MHC', name: 'Matthew Henry', license: '', rows }], commList: LIST });
  const body = find(tree, n => n.props && n.props.className === 'commentary-body');
  assert.equal(body.length, 1);
  const html = body[0].props.dangerouslySetInnerHTML.__html;
  assert.ok(html.includes('data-ref="Genesis 1:1"') && html.includes('data-ref="1 Corinthians 13:4"'), html);
  assert.ok(!html.includes('Philippians') && !html.includes('Philemon') && !/Fig\. 3<\/span>/.test(html), html);
});
