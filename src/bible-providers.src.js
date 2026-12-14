// bible-providers.src.js — licensed-Bible providers (a church brings its OWN API key; see
// reference/SCOPE-LICENSED-BIBLE-API-2026-12-14.md). Bundled -> vendor/bible-providers.js, exposes window.BibleProviders.
// Interface: provider = { id, name, validateKey(key), fetchChapter(key, providerBibleId, book, chapter) }.
// Nothing here throws on a network failure: every call resolves to an object carrying `error`.
// CALLERS (rule 2): app/stew-dashboard.jsx DashLicensedBibles (validateKey). fetchChapter has no caller yet (reader = chunk 2).

const API_BIBLE_BASE = 'https://api.scripture.api.bible/v1';

// USFM book codes in canonical order; `book` may be 1..66, a USFM code ('GEN'), or an English name ('Genesis', '1 John').
const USFM = ['GEN','EXO','LEV','NUM','DEU','JOS','JDG','RUT','1SA','2SA','1KI','2KI','1CH','2CH','EZR','NEH','EST','JOB','PSA','PRO','ECC','SNG','ISA','JER','LAM','EZK','DAN','HOS','JOL','AMO','OBA','JON','MIC','NAM','HAB','ZEP','HAG','ZEC','MAL','MAT','MRK','LUK','JHN','ACT','ROM','1CO','2CO','GAL','EPH','PHP','COL','1TH','2TH','1TI','2TI','TIT','PHM','HEB','JAS','1PE','2PE','1JN','2JN','3JN','JUD','REV'];
const NAMES = ['Genesis','Exodus','Leviticus','Numbers','Deuteronomy','Joshua','Judges','Ruth','1 Samuel','2 Samuel','1 Kings','2 Kings','1 Chronicles','2 Chronicles','Ezra','Nehemiah','Esther','Job','Psalms','Proverbs','Ecclesiastes','Song of Solomon','Isaiah','Jeremiah','Lamentations','Ezekiel','Daniel','Hosea','Joel','Amos','Obadiah','Jonah','Micah','Nahum','Habakkuk','Zephaniah','Haggai','Zechariah','Malachi','Matthew','Mark','Luke','John','Acts','Romans','1 Corinthians','2 Corinthians','Galatians','Ephesians','Philippians','Colossians','1 Thessalonians','2 Thessalonians','1 Timothy','2 Timothy','Titus','Philemon','Hebrews','James','1 Peter','2 Peter','1 John','2 John','3 John','Jude','Revelation'];

function usfmOf(book) {
  if (typeof book === 'number' && book >= 1 && book <= 66) return USFM[book - 1];
  const s = String(book == null ? '' : book).trim();
  if (/^\d+$/.test(s)) { const n = +s; return n >= 1 && n <= 66 ? USFM[n - 1] : ''; }
  const u = s.toUpperCase();
  if (USFM.indexOf(u) !== -1) return u;
  const i = NAMES.findIndex(n => n.toLowerCase() === s.toLowerCase());
  if (i !== -1) return USFM[i];
  if (/^psalm$/i.test(s)) return 'PSA';
  return '';
}

async function apiBibleGet(key, path) {
  let r;
  try { r = await fetch(API_BIBLE_BASE + path, { headers: { 'api-key': String(key || '') } }); }
  catch (e) { return { error: 'network' }; }
  if (r.status === 401 || r.status === 403) return { error: 'badkey', status: r.status };
  if (!r.ok) return { error: 'http', status: r.status };
  try { return { json: await r.json() }; } catch (e) { return { error: 'badresponse' }; }
}

// Split API.Bible's `content-type=text` body ("[1] In the beginning ... [2] And ...") into verses.
function splitVerses(text) {
  const out = [], re = /\[(\d+)\]\s*/g;
  const marks = []; let m;
  while ((m = re.exec(String(text || '')))) marks.push({ n: +m[1], at: m.index, end: re.lastIndex });
  for (let i = 0; i < marks.length; i++) {
    const t = String(text).slice(marks[i].end, i + 1 < marks.length ? marks[i + 1].at : undefined).replace(/\s+/g, ' ').trim();
    if (t) out.push({ number: marks[i].n, text: t });
  }
  return out;
}

const apiBible = {
  id: 'api-bible',
  name: 'API.Bible',
  // -> { valid: true, translations: [{ id, providerBibleId, name, abbreviation }] } | { valid: false, error }
  async validateKey(key) {
    const k = String(key || '').trim();
    if (!k) return { valid: false, error: 'empty' };
    const r = await apiBibleGet(k, '/bibles?language=eng');
    if (r.error) return { valid: false, error: r.error };
    const data = r.json && Array.isArray(r.json.data) ? r.json.data : null;
    if (!data) return { valid: false, error: 'badresponse' };
    const translations = data.filter(b => b && b.id && b.language && b.language.id === 'eng').map(b => ({
      id: String(b.abbreviationLocal || b.abbreviation || b.id),
      providerBibleId: String(b.id),
      name: String(b.nameLocal || b.name || b.abbreviation || b.id),
      abbreviation: String(b.abbreviationLocal || b.abbreviation || ''),
    }));
    return { valid: true, translations };
  },
  // -> { verses: [{ number, text }], copyright } | { verses: [], copyright: '', error }
  async fetchChapter(key, providerBibleId, book, chapter) {
    const code = usfmOf(book), ch = parseInt(chapter, 10);
    if (!code || !(ch >= 1) || !providerBibleId) return { verses: [], copyright: '', error: 'badref' };
    const q = '?content-type=text&include-notes=false&include-titles=false&include-chapter-numbers=false&include-verse-numbers=true';
    const r = await apiBibleGet(key, '/bibles/' + encodeURIComponent(providerBibleId) + '/chapters/' + code + '.' + ch + q);
    if (r.error) return { verses: [], copyright: '', error: r.error };
    const d = r.json && r.json.data;
    if (!d || typeof d.content !== 'string') return { verses: [], copyright: '', error: 'badresponse' };
    return { verses: splitVerses(d.content), copyright: String(d.copyright || '') };
  },
};

// ESV API (api.esv.org) — Crossway's official API. Free tier with key. ESV only.
const ESV_BASE = 'https://api.esv.org/v3/passage/text';

const esvApi = {
  id: 'esv-api',
  name: 'ESV API (Crossway)',
  async validateKey(key) {
    const k = String(key || '').trim();
    if (!k) return { valid: false, error: 'empty' };
    let r;
    try { r = await fetch(ESV_BASE + '/?q=John+3:16', { headers: { Authorization: 'Token ' + k } }); }
    catch (e) { return { valid: false, error: 'network' }; }
    if (r.status === 401 || r.status === 403) return { valid: false, error: 'badkey', status: r.status };
    if (!r.ok) return { valid: false, error: 'http', status: r.status };
    try { await r.json(); } catch (e) { return { valid: false, error: 'badresponse' }; }
    return { valid: true, translations: [{ id: 'ESV', providerBibleId: 'ESV', name: 'English Standard Version', abbreviation: 'ESV' }] };
  },
  async fetchChapter(key, _providerBibleId, book, chapter) {
    const code = usfmOf(book), ch = parseInt(chapter, 10);
    if (!code || !(ch >= 1)) return { verses: [], copyright: '', error: 'badref' };
    const name = NAMES[USFM.indexOf(code)] || code;
    const q = encodeURIComponent(name + ' ' + ch);
    let r;
    try { r = await fetch(ESV_BASE + '/?q=' + q + '&include-headings=false&include-footnotes=false&include-verse-numbers=true&include-passage-references=false&indent-paragraphs=0', { headers: { Authorization: 'Token ' + String(key || '') } }); }
    catch (e) { return { verses: [], copyright: '', error: 'network' }; }
    if (r.status === 401 || r.status === 403) return { verses: [], copyright: '', error: 'badkey' };
    if (!r.ok) return { verses: [], copyright: '', error: 'http' };
    let j;
    try { j = await r.json(); } catch (e) { return { verses: [], copyright: '', error: 'badresponse' }; }
    const text = Array.isArray(j.passages) ? j.passages.join('\n') : '';
    return { verses: splitVerses(text), copyright: 'Scripture quotations are from the ESV® Bible, copyright © 2001 by Crossway.' };
  },
};

// Biblia API (biblia.com) — Faithlife/Logos. Several translations. Free tier with key.
const BIBLIA_BASE = 'https://api.biblia.com/v1/bible';

const bibliaApi = {
  id: 'biblia',
  name: 'Biblia (Faithlife)',
  async validateKey(key) {
    const k = String(key || '').trim();
    if (!k) return { valid: false, error: 'empty' };
    let r;
    try { r = await fetch(BIBLIA_BASE + '/find?key=' + encodeURIComponent(k)); }
    catch (e) { return { valid: false, error: 'network' }; }
    if (r.status === 401 || r.status === 403) return { valid: false, error: 'badkey', status: r.status };
    if (!r.ok) return { valid: false, error: 'http', status: r.status };
    let j;
    try { j = await r.json(); } catch (e) { return { valid: false, error: 'badresponse' }; }
    const bibles = Array.isArray(j.bibles) ? j.bibles : [];
    const translations = bibles.filter(b => b && b.bible).map(b => ({
      id: String(b.abbreviation || b.bible),
      providerBibleId: String(b.bible),
      name: String(b.title || b.bible),
      abbreviation: String(b.abbreviation || ''),
    }));
    return { valid: true, translations };
  },
  async fetchChapter(key, providerBibleId, book, chapter) {
    const code = usfmOf(book), ch = parseInt(chapter, 10);
    if (!code || !(ch >= 1) || !providerBibleId) return { verses: [], copyright: '', error: 'badref' };
    const name = NAMES[USFM.indexOf(code)] || code;
    const passage = encodeURIComponent(name + ' ' + ch);
    let r;
    try { r = await fetch(BIBLIA_BASE + '/content/' + encodeURIComponent(providerBibleId) + '.txt?key=' + encodeURIComponent(String(key || '')) + '&passage=' + passage + '&style=oneVersePerLine'); }
    catch (e) { return { verses: [], copyright: '', error: 'network' }; }
    if (r.status === 401 || r.status === 403) return { verses: [], copyright: '', error: 'badkey' };
    if (!r.ok) return { verses: [], copyright: '', error: 'http' };
    let text;
    try { text = await r.text(); } catch (e) { return { verses: [], copyright: '', error: 'badresponse' }; }
    const lines = text.split('\n').filter(l => l.trim());
    const verses = lines.map((l, i) => ({ number: i + 1, text: l.trim() }));
    return { verses, copyright: '' };
  },
};

window.BibleProviders = { providers: { 'api-bible': apiBible, 'esv-api': esvApi, 'biblia': bibliaApi }, usfmOf };
