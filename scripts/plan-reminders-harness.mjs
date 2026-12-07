// Shared by the three reading-plan-reminder tests: runs the REAL app/reminders.jsx in a vm with a fake
// LocalNotifications plugin, and lifts the REAL functions out of app/app.jsx (never a mirror).
import { readFileSync } from 'node:fs';
import { createContext, Script } from 'node:vm';
import { fnBody } from './test-slice.mjs';

export const REM = readFileSync(new URL('../app/reminders.jsx', import.meta.url), 'utf8');
export const APP = readFileSync(new URL('../app/app.jsx', import.meta.url), 'utf8');
export const PLAN_ID = 2100000001;

export function makeEnv(prefs) {
  const scheduled = [], cancelled = [], storage = {}, listeners = [];
  if (prefs) storage['trinityone.notif'] = JSON.stringify(prefs);
  const ctx = createContext({
    window: { Capacitor: { Plugins: { LocalNotifications: {
      requestPermissions: async () => { env.permAsks++; return { display: 'granted' }; },
      schedule: async (o) => { scheduled.push(...o.notifications); },
      cancel: async (o) => { cancelled.push(...o.notifications.map(n => n.id)); },
      addListener: (n, f) => { listeners.push([n, f]); },
    } } } },
    localStorage: { getItem: k => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); }, removeItem: k => { delete storage[k]; } },
    JSON, Date, Number, parseInt, atob: globalThis.atob, Notification: { permission: 'granted' }, console,
    setTimeout, clearTimeout, navigator: {}, fetch: async () => ({ json: async () => ({}) }),
  });
  new Script(REM, { filename: 'reminders.jsx' }).runInContext(ctx);
  const env = { ctx, win: ctx.window, scheduled, cancelled, storage, listeners, permAsks: 0 };
  return env;
}

// lift `anchor`'s construct from app.jsx and evaluate it with the given free variables
export function lift(anchor, vars = {}, wrap = (b) => b) {
  const body = fnBody(APP, anchor);
  const names = Object.keys(vars);
  return new Function(...names, 'return (' + wrap(body) + ');')(...names.map(n => vars[n]));
}
export const liftFn = (name, vars) => lift('function ' + name, vars, b => b);
export const liftObjMethod = (anchor, vars) => lift(anchor, vars, b => '{ ' + b + ' }');
export { fnBody };
