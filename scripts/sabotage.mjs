// SABOTAGE RUNNER — proves a test can actually SEE the bug it claims to guard.
//
//   node scripts/sabotage.mjs                 # every case
//   node scripts/sabotage.mjs remember        # cases whose name matches
//
// WHY THIS EXISTS. The 2026-08-07 pre-merge audit found ten defects on a branch whose suite was green over
// all ten. The mechanism was not carelessness — it was that the tests were written by whoever wrote the code,
// so they assert the properties their author had already thought of. Two examples from that branch:
//
//   * a test named "locking clears the remembered seed" whose whole assertion was
//     `assert.match(body, /rememberClear\(\)/)`. The defect was that the call is not AWAITED. The test asserts
//     the call exists. It can never see the bug.
//   * a test named "removing the PIN and regenerating both clear it" that enumerated two call sites. The
//     defect was that the OTHER two call sites were missed — it enumerated the same list the code got wrong.
//
// So "the test passes" is not evidence. The question a test must answer is "does it go RED when the fix is
// removed?" This runner asks that question mechanically: it breaks the fix on purpose and requires the test
// to fail. A case that still passes under sabotage is reported as a FAILING GUARD — the code may well be
// correct, but nothing is watching it, which is the state that shipped all ten.
//
// It never touches the real tree: everything happens in a throwaway copy, so a case can mutate freely and an
// interrupted run cannot leave a sabotaged file behind.
import { execFileSync, execSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { CASES } from './sabotage-cases.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const filter = process.argv[2] || '';
const cases = CASES.filter(c => !filter || c.name.includes(filter));
if (!cases.length) { console.error('no cases match ' + JSON.stringify(filter)); process.exit(2); }

// A copy of the WORKING TREE, not of HEAD — the fix under test is usually uncommitted at this point.
// SANDBOX ON THE BIG DISK, NOT THE SYSTEM ONE. Each run copies the working tree (~20 MB) and this box's /tmp
// lives on a 156 GB root filesystem that is routinely near full, while the project sits on a 1.9 TB volume with
// room to spare. A harness that competes with the operating system for disk is a harness that fails for reasons
// that have nothing to do with the code under test — which is exactly what happened on 2026-08-16.
const SCRATCH = process.env.TRINITY_SCRATCH || '/mnt/storage/tmp/trinity-scratch';
const SANDBOX = mkdtempSync(join(existsSync(SCRATCH) ? SCRATCH : tmpdir(), 'sabotage-'));
console.log('sandbox: ' + SANDBOX + '\n');
for (const d of ['src', 'app', 'scripts', 'vendor', 'relay-app']) cpSync(join(ROOT, d), join(SANDBOX, d), { recursive: true });
// Root-level scripts count too — join.js and pills.js are shipped code with tests of their own, and a case
// that mutates a file the sandbox never copied dies with ENOENT rather than reporting anything useful.
for (const f of ['package.json', 'index.html', 'steward.html', 'engine.js', 'join.js', 'join.html',
                 'pills.js', 'welcome.html', 'help.html', 'switching.js', 'android-cta.js', 'nav-menu.js']) {
  if (existsSync(join(ROOT, f))) cpSync(join(ROOT, f), join(SANDBOX, f));
}
// FIND A REAL node_modules, AND STOP IF THERE IS NONE. This linked ROOT/node_modules unconditionally. A git
// worktree does not have one — `git worktree add` checks out tracked files only — so in a worktree the link
// dangled, `npx esbuild` in every rebuild tried the network instead and failed, and 27 of the cases reported
// BUILD-FAILED with no explanation of why. That direction is at least safe (a case that cannot build counts
// as a failure, so the harness cannot manufacture a false green) but it makes the whole run unreproducible
// anywhere but this box, which is most of the value of having it. Walk up instead — a worktree under
// .claude/worktrees/ finds the main checkout's modules two or three levels up — and say so plainly if not.
let MODULES = null;
for (let d = ROOT, i = 0; i < 6 && !MODULES; i++, d = dirname(d)) {
  if (existsSync(join(d, 'node_modules', 'esbuild'))) MODULES = join(d, 'node_modules');
}
if (!MODULES) {
  console.error('no node_modules with esbuild found at or above ' + ROOT + '\n' +
    '  Every src/*.src.js case rebuilds its bundle before running, because the tests read vendor/.\n' +
    '  Run npm install in the main checkout first — in a git worktree, in the repo it was created from.');
  process.exit(2);
}
symlinkSync(MODULES, join(SANDBOX, 'node_modules'));
// AND TELL THE TESTS WHERE THE HISTORY IS. The sandbox is a copy of four directories, not a git repository,
// so any test that reads the PREVIOUS build with `git show` — the two-relay convergence test and the
// closed-network one both do — dies before the sabotage is applied and reports BROKEN-BASELINE, which looks
// exactly like a broken test rather than a missing .git. Read-only: `show` and `rev-parse` only.
process.env.TRINITY_GIT_ROOT = ROOT;

// REBUILD THE BUNDLE THE TEST ACTUALLY READS. Mutating src/ proves nothing about a test that lifts from
// vendor/ — and several do, because vendor/ is what the APK and the console load. Without this the runner
// reports a confident "ok" for a guard that never saw the mutation at all; it scored two that way the first
// time this was tried. esbuild is reached through the symlinked node_modules, so the sandbox rebuilds the
// same way the repo does.
// A SOURCE FILE MAY FEED MORE THAN ONE BUNDLE, so this maps to a LIST. src/relay-net.src.js is imported by
// both engines (the member app and the console must answer "is this relay one of ours?" identically), and
// rebuilding only one of them would leave the other bundle un-sabotaged — a case that then reports ok on the
// strength of a test that never saw the mutation in half the code it lifts.
const BUILD_FOR = {
  'src/steward.src.js': ['scripts/build-steward.sh'],
  // the care screen's publishNeed is read from THIS bundle by the tests that lift it; without the entry a case on
  // src/steward-meals.src.js mutates a file nothing reads and reports BLIND GUARD for a guard that never saw it
  'src/steward-meals.src.js': ['scripts/build-steward-meals.sh'],
  'src/identity.src.js': ['scripts/build-identity.sh'],
  'src/fellowship.src.js': ['scripts/build-fellowship.sh'],
  'src/relay-identity.src.js': ['scripts/build-fellowship.sh', 'scripts/build-steward.sh'],
  'src/relay-net.src.js': ['scripts/build-fellowship.sh', 'scripts/build-steward.sh'],
};
const rebuild = (file) => {
  const scripts = BUILD_FOR[file];
  if (!scripts) return true;
  for (const script of scripts) {
    try { execSync('bash ' + script, { cwd: SANDBOX, stdio: 'pipe', timeout: 120000 }); }
    catch (e) { return false; }
  }
  return true;
};

const runTest = (testFile) => {
  try {
    execFileSync(process.execPath, ['--test', testFile], { cwd: SANDBOX, stdio: 'pipe', timeout: 240000 });
    return { passed: true };
  } catch (e) {
    const out = String((e.stdout || '') + (e.stderr || ''));
    return { passed: false, out };
  }
};

let bad = 0;
const rows = [];
for (const c of cases) {
  const target = join(SANDBOX, c.file);
  const original = readFileSync(target, 'utf8');

  // 1. HEALTHY: the guard must pass before we break anything. If it does not, the case is mis-specified and
  //    a later red tells us nothing.
  if (!rebuild(c.file)) {
    rows.push([c.name, 'BUILD-FAILED', 'could not rebuild the bundle in the sandbox before the baseline run']);
    bad++;
    continue;
  }
  const healthy = runTest(c.test);
  if (!healthy.passed) {
    rows.push([c.name, 'BROKEN-BASELINE', 'the test fails BEFORE sabotage — fix the test or the code first']);
    bad++;
    continue;
  }

  // 2. SABOTAGED: undo the fix and require the guard to notice.
  const n = original.split(c.find).length - 1;
  if (n !== (c.count || 1)) {
    rows.push([c.name, 'NO-ANCHOR', `expected ${c.count || 1} occurrence(s) of the anchor, found ${n}`]);
    bad++;
    continue;
  }
  // `also` — OTHER edits applied TOGETHER with the first, for a guard whose fix has a twin: two independent
  // fixes that each provoke the same outcome (a relay's challenge and the console's own question), where
  // removing either one alone leaves the behaviour in place and so cannot turn any test red. Each edit has its
  // own anchor check; one case, one verdict. Absent for every case that predates it.
  const extras = [];
  for (const x of (c.also || [])) {
    const xt = join(SANDBOX, x.file), xo = readFileSync(xt, 'utf8'), xn = xo.split(x.find).length - 1;
    if (xn !== (x.count || 1)) { rows.push([c.name, 'NO-ANCHOR', `also ${x.file}: expected ${x.count || 1} occurrence(s) of the anchor, found ${xn}`]); bad++; extras.length = 0; extras.push(null); break; }
    extras.push({ x, xt, xo });
  }
  if (extras.includes(null)) continue;
  writeFileSync(target, original.split(c.find).join(c.replace));
  for (const e of extras) writeFileSync(e.xt, e.xo.split(e.x.find).join(e.x.replace));
  const built = [c.file, ...extras.map(e => e.x.file)].every(f => rebuild(f));
  const broken = built ? runTest(c.test) : { passed: false };
  writeFileSync(target, original);
  for (const e of extras) writeFileSync(e.xt, e.xo);
  for (const f of new Set([c.file, ...extras.map(e => e.x.file)])) rebuild(f);   // leave the sandbox consistent for the next case

  if (broken.passed) {
    rows.push([c.name, 'BLIND GUARD', 'the fix was removed and the test still passed — nothing is watching this']);
    bad++;
  } else {
    rows.push([c.name, 'ok', 'went red when the fix was removed']);
  }
}

const w = Math.max(...rows.map(r => r[0].length));
console.log('SABOTAGE RESULTS\n');
for (const [name, verdict, why] of rows) {
  console.log(`  ${verdict === 'ok' ? '✓' : '✗'} ${name.padEnd(w)}  ${verdict.padEnd(15)} ${why}`);
}
console.log(`\n  ${rows.length - bad}/${rows.length} guards proved they can see their own bug`);
try { rmSync(SANDBOX, { recursive: true, force: true }); } catch (e) {}
process.exit(bad ? 1 : 0);
