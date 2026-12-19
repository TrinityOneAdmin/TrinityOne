// Import presets are well-formed and each one's own headers map to a name + the expected child pre-tick.
// Run: node --test scripts/import-presets-valid.test.mjs
// The mapper below is a MINIMAL COPY of the shared contract (the real one is ImportMap in Builder A's branch).
// Loads app/import-presets.jsx as shipped (classic script, run in a vm with a fake window).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = { window: {} };
vm.runInNewContext(readFileSync(new URL('../app/import-presets.jsx', import.meta.url), 'utf8'), ctx);
const PRESETS = ctx.window.IMPORT_PRESETS;
const norm = s => String(s == null ? '' : s).trim().toLowerCase();
const NOW = new Date('2026-12-16T00:00:00Z');

function mapRow(preset, headers, cells) {
  const idx = h => headers.map(norm).indexOf(norm(h));
  const get = h => { const i = idx(h); return i < 0 ? '' : String(cells[i] || '').trim(); };
  const n = preset.name;
  const name = n.combine ? n.combine.map(get).filter(Boolean).join(' ') : get(n.column);
  let isChild = false; const c = preset.child;
  if (c && c.column) isChild = c.yes.map(norm).includes(norm(get(c.column)));
  else if (c && c.fromRole) isChild = c.childRoles.map(norm).includes(norm(get(c.fromRole)));
  else if (c && c.fromDob) {
    const d = new Date(get(c.fromDob));
    if (!isNaN(d)) { const a = new Date(NOW); a.setUTCFullYear(a.getUTCFullYear() - 18); isChild = d > a; }
  }
  return { name, isChild };
}
const headersOf = p => [
  ...(p.name.combine || [p.name.column]),
  ...(p.child ? [p.child.column || p.child.fromRole || p.child.fromDob] : []),
  ...(p.about ? [p.about.column] : []),
  ...(p.safeguard ? [p.safeguard.column] : []),
];
// A child-valued and an adult-valued cell for the preset's own child mode.
const childVal = p => p.child.column ? p.child.yes[0] : p.child.fromRole ? p.child.childRoles[0] : '2015-05-01';
const adultVal = p => p.child.column ? 'no' : p.child.fromRole ? 'head' : '1980-05-01';

test('every preset is well-formed, ids unique, required vendors present', () => {
  assert.ok(Array.isArray(PRESETS) && PRESETS.length >= 8);
  const ids = PRESETS.map(p => p.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const want of ['churchsuite', 'planningcenter', 'breeze', 'churchtrac', 'servantkeeper', 'realm', 'elvanto', 'other'])
    assert.ok(ids.includes(want), want);
  for (const p of PRESETS) {
    assert.ok(p.id && p.label, 'id+label');
    assert.ok(p.name && (!!p.name.combine !== !!p.name.column), p.id + ' name is combine XOR column');
    if (p.name.combine) assert.ok(p.name.combine.length >= 2 && p.name.combine.every(s => s && typeof s === 'string'));
  }
});

test('each child uses exactly one mode with the right keys', () => {
  for (const p of PRESETS) {
    if (!p.child) continue;
    const c = p.child, modes = ['column', 'fromRole', 'fromDob'].filter(k => c[k]);
    assert.equal(modes.length, 1, p.id + ' one mode');
    if (c.column) { assert.ok(Array.isArray(c.yes) && c.yes.length); assert.deepEqual(Object.keys(c).sort(), ['column', 'yes']); }
    if (c.fromRole) { assert.ok(Array.isArray(c.childRoles) && c.childRoles.length); assert.deepEqual(Object.keys(c).sort(), ['childRoles', 'fromRole']); }
    if (c.fromDob) assert.deepEqual(Object.keys(c), ['fromDob']);
  }
});

test('optional about/safeguard have the right shape; safeguard only where a vendor carries it', () => {
  for (const p of PRESETS) {
    if (p.about) assert.ok(p.about.column);
    if (p.safeguard) { assert.ok(p.safeguard.column && p.safeguard.yes.length); }
  }
  const sg = PRESETS.filter(p => p.safeguard).map(p => p.id);
  assert.equal(JSON.stringify(sg), JSON.stringify(['planningcenter']));
  assert.ok(!PRESETS.find(p => p.id === 'churchsuite').safeguard, 'ChurchSuite export has no DBS status');
});

test('a synthetic CSV from each preset\'s own headers yields a name and the expected child pre-tick', () => {
  for (const p of PRESETS) {
    const H = headersOf(p).map(h => h.toUpperCase());   // header match is case-insensitive
    const cells = (nameParts, childCell) => H.map((h, i) => {
      const orig = headersOf(p)[i];
      if (p.name.combine && p.name.combine.includes(orig)) return nameParts[p.name.combine.indexOf(orig)];
      if (orig === p.name.column) return nameParts.join(' ');
      return p.child && orig === (p.child.column || p.child.fromRole || p.child.fromDob) ? childCell : '';
    });
    const kid = mapRow(p, H, cells(['Ada', 'Lovelace'], p.child ? childVal(p) : ''));
    assert.equal(kid.name, 'Ada Lovelace', p.id);
    assert.equal(kid.isChild, !!p.child, p.id + ' child pre-tick');
    if (p.child) {
      const adult = mapRow(p, H, cells(['Bob', 'Smith'], adultVal(p)));
      assert.equal(adult.name, 'Bob Smith', p.id); assert.equal(adult.isChild, false, p.id + ' adult not ticked');
    }
  }
});

// 2026-12-16 header research. Realm is CONFIRMED; the rest are LIKELY (unverified) and the importer's column-remap
// step is their safety net. These pin the corrected values, not the confidence labels.
test('preset corrections: Realm family-position, Breeze/Elvanto/Servant Keeper DOB headers, ChurchSuite has no role column', () => {
  const by = id => PRESETS.find(p => p.id === id);
  const eq = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));   // the presets come from another vm context: deepEqual would compare prototypes
  eq(by('realm').name.combine, ['First Name', 'Last Name']);
  eq(by('realm').child, { fromRole: 'Family Position', childRoles: ['child'] }, 'Head/Spouse/Other are adults; only Child pre-ticks');
  eq(by('breeze').child, { fromDob: 'Birthdate' });
  eq(by('elvanto').name.combine, ['First Name', 'Last Name']);
  eq(by('elvanto').child, { fromDob: 'Birthday' });
  eq(by('servantkeeper').child, { fromDob: 'Birth Date' });
  eq(by('churchsuite').name.combine.map(norm), ['first name', 'last name']);
  eq(by('churchsuite').child, { fromDob: 'Date of Birth' }, 'ChurchSuite has no family-role column');
  // a Realm "Head" is an adult and a "Child" is ticked, through the same mapper the other presets use
  const H = ['First Name', 'Last Name', 'Family Position'];
  assert.equal(mapRow(by('realm'), H, ['A', 'B', 'Child']).isChild, true);
  for (const adult of ['Head', 'Spouse', 'Other']) assert.equal(mapRow(by('realm'), H, ['A', 'B', adult]).isChild, false, adult);
});
