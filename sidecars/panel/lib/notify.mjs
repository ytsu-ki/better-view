import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { tr } from './i18n.mjs';
import { AG_DIR, isAlive } from './hub.mjs';

const NOTIFIER_VER = '0.9.2', NOTIFIER_BUNDLE_ID = 'dev.betterview.notify', BUILD_RETRY_MS = 10 * 60_000, buildFail = new Map();
export const NOTIFIER_APP = process.env.BETTER_VIEW_NOTIFIER_APP || join(homedir(), 'Library', 'Application Support', 'BetterView', 'BetterViewNotify.app');
export const NOTIFIER_BIN = (app = NOTIFIER_APP) => join(app, 'Contents', 'MacOS', 'BetterViewNotify');
export const NOTIFY_SETTINGS_URL = `x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=${NOTIFIER_BUNDLE_ID}`;
export const openNotifySettings = (run = execFile) => (process.platform === 'darwin' ? (run('/usr/bin/open', [NOTIFY_SETTINGS_URL], { timeout: 5000 }, () => {}), true) : false);
export const HID_IDLE_EXEMPT_MS = 60_000;
const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
const clip = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const execOut = (bin, args, timeout = 1000) => new Promise((res) => execFile(bin, args, { encoding: 'utf8', timeout }, (e, out) => res(e ? '' : String(out || ''))));
export const notifyEnabled = () => process.platform === 'darwin' && process.env.BETTER_VIEW_NOTIFY !== '0';
export const notifySoundEnabled = () => process.env.BETTER_VIEW_NOTIFY_SOUND !== '0';
export const LEASE_FILE = process.env.BETTER_VIEW_LEASE || join(homedir(), '.cache', 'better-view', `notifier-${createHash('sha1').update(AG_DIR).digest('hex').slice(0, 8)}.json`);
export const LEASE_MS = 30_000;

const ICON_SWIFT = `import AppKit; import CoreGraphics
let outDir = CommandLine.arguments[1], sizes = [("icon_16x16.png",16),("icon_16x16@2x.png",32),("icon_32x32.png",32),("icon_32x32@2x.png",64),("icon_128x128.png",128),("icon_128x128@2x.png",256),("icon_256x256.png",256),("icon_256x256@2x.png",512),("icon_512x512.png",512),("icon_512x512@2x.png",1024)]
func col(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> CGColor { CGColor(srgbRed: r/255, green: g/255, blue: b/255, alpha: a) }
for (name, px) in sizes { let cs = CGColorSpace(name: CGColorSpace.sRGB)!; guard let ctx = CGContext(data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0, space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { continue }; let pad = CGFloat(px) * 0.0625, box = CGFloat(px) - pad * 2, s = box / 64.0; ctx.translateBy(x: pad, y: pad); ctx.translateBy(x: 0, y: box); ctx.scaleBy(x: s, y: -s); ctx.setAllowsAntialiasing(true); ctx.setShouldAntialias(true); ctx.saveGState(); ctx.addPath(CGPath(roundedRect: CGRect(x: 0, y: 0, width: 64, height: 64), cornerWidth: 14, cornerHeight: 14, transform: nil)); ctx.clip(); if let g = CGGradient(colorsSpace: cs, colors: [col(31,111,235), col(79,70,229)] as CFArray, locations: [0,1]) { ctx.drawLinearGradient(g, start: .zero, end: CGPoint(x: 64, y: 64), options: []) }; ctx.restoreGState(); ctx.setStrokeColor(col(255,255,255)); ctx.setLineWidth(3.6); ctx.setLineCap(.round); ctx.beginPath(); ctx.move(to: CGPoint(x: 18, y: 23)); ctx.addLine(to: CGPoint(x: 18, y: 49)); ctx.move(to: CGPoint(x: 18, y: 34)); ctx.addLine(to: CGPoint(x: 32, y: 34)); ctx.move(to: CGPoint(x: 18, y: 49)); ctx.addLine(to: CGPoint(x: 32, y: 49)); ctx.strokePath(); for (cx, cy, c) in [(18.0,18.0,col(255,255,255)),(37.0,34.0,col(63,185,80)),(37.0,49.0,col(210,153,34))] { ctx.setFillColor(c); ctx.fillEllipse(in: CGRect(x: cx-5, y: cy-5, width: 10, height: 10)) }; ctx.setFillColor(col(255,255,255,0.88)); ctx.addPath(CGPath(roundedRect: CGRect(x: 26, y: 14, width: 26, height: 8), cornerWidth: 4, cornerHeight: 4, transform: nil)); ctx.fillPath(); if let img = ctx.makeImage(), let png = NSBitmapImageRep(cgImage: img).representation(using: .png, properties: [:]) { try? png.write(to: URL(fileURLWithPath: "\\(outDir)/\\(name)")) } }`;
const MAIN_SWIFT = `import AppKit; import UserNotifications
final class Delegate: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
  let center = UNUserNotificationCenter.current(); var clicked = false
  func activate() { for bid in ["com.google.antigravity", "com.google.GeminiMacOS"] { if let app = NSRunningApplication.runningApplications(withBundleIdentifier: bid).first { app.activate(options: [.activateAllWindows, .activateIgnoringOtherApps]); return } }; let u = URL(fileURLWithPath: "/Applications/Antigravity.app"); if FileManager.default.fileExists(atPath: u.path) { NSWorkspace.shared.openApplication(at: u, configuration: .init()) { _, _ in } } }
  func applicationDidFinishLaunching(_ n: Notification) {
    center.delegate = self; let a = Array(CommandLine.arguments.dropFirst())
    if a.first == "--check" { DispatchQueue.main.asyncAfter(deadline: .now() + 4) { exit(4) }; center.getNotificationSettings { s in switch s.authorizationStatus { case .authorized, .provisional: print("authorized"); exit(0); case .notDetermined: print("notDetermined"); exit(1); default: print("denied"); exit(2) } }; return }
    guard a.first == "--send", a.count >= 4 else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { if !self.clicked { self.activate() }; DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { NSApp.terminate(nil) } }; return }
    let title = a[1], sub = a[2], body = a[3], snd = a.count > 4 ? a[4] != "0" : true, id = a.count > 5 && !a[5].isEmpty ? a[5] : UUID().uuidString
    DispatchQueue.main.asyncAfter(deadline: .now() + 25) { exit(4) }
    func post() { let c = UNMutableNotificationContent(); c.title = title; if !sub.isEmpty { c.subtitle = sub }; c.body = body; if snd { c.sound = .default }; self.center.add(UNNotificationRequest(identifier: id, content: c, trigger: nil)) { e in if let e = e { fputs("notify-add-failed: \\(e.localizedDescription)\\n", stderr); exit(3) }; DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { exit(0) } } }
    center.getNotificationSettings { s in switch s.authorizationStatus { case .authorized, .provisional: post(); case .notDetermined: self.center.requestAuthorization(options: [.alert, .sound]) { g, e in guard g else { fputs("notify-auth-denied: \\(e?.localizedDescription ?? "denied")\\n", stderr); exit(2) }; post() }; default: fputs("notify-auth-denied: enable Better View in System Settings > Notifications\\n", stderr); exit(2) } }
  }
  func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification, withCompletionHandler d: @escaping (UNNotificationPresentationOptions) -> Void) { d([.banner, .sound, .list]) }
  func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse, withCompletionHandler d: @escaping () -> Void) { clicked = true; activate(); d(); DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { NSApp.terminate(nil) } }
}
let app = NSApplication.shared; app.setActivationPolicy(.accessory); let del = Delegate(); app.delegate = del; app.run()`;

const INFO_PLIST = `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${NOTIFIER_BUNDLE_ID}</string><key>CFBundleName</key><string>Better View</string><key>CFBundleDisplayName</key><string>Better View</string><key>CFBundleExecutable</key><string>BetterViewNotify</string><key>CFBundleIconFile</key><string>AppIcon</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>${NOTIFIER_VER}</string><key>CFBundleVersion</key><string>${NOTIFIER_VER}</string><key>LSUIElement</key><true/><key>NSUserNotificationAlertStyle</key><string>alert</string></dict></plist>`;

export function ensureNotifierApp(appPath = NOTIFIER_APP, exec = execFileSync) {
  if (process.platform !== 'darwin') return null;
  const bin = NOTIFIER_BIN(appPath), plist = join(appPath, 'Contents', 'Info.plist');
  try { if (existsSync(bin) && existsSync(plist) && readFileSync(plist, 'utf8').includes(`<string>${NOTIFIER_VER}</string>`)) return bin; } catch {}
  if (Date.now() - (buildFail.get(appPath) || 0) < BUILD_RETRY_MS) return null;
  let tmp = null;
  try {
    mkdirSync(dirname(appPath), { recursive: true, mode: 0o700 });
    tmp = mkdtempSync(join(dirname(appPath), '.bv-notify-'));
    const iconSrc = join(tmp, 'icon.swift'), iconBin = join(tmp, 'genicon'), iconset = join(tmp, 'AppIcon.iconset'), mainSrc = join(tmp, 'main.swift'), stage = join(tmp, 'BetterViewNotify.app');
    mkdirSync(iconset, { recursive: true }); mkdirSync(join(stage, 'Contents', 'MacOS'), { recursive: true }); mkdirSync(join(stage, 'Contents', 'Resources'), { recursive: true });
    writeFileSync(iconSrc, ICON_SWIFT); writeFileSync(mainSrc, MAIN_SWIFT);
    exec('/usr/bin/swiftc', ['-O', iconSrc, '-o', iconBin], { timeout: 20_000 });
    exec(iconBin, [iconset], { timeout: 10_000 });
    exec('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', join(stage, 'Contents', 'Resources', 'AppIcon.icns')], { timeout: 10_000 });
    exec('/usr/bin/swiftc', ['-O', mainSrc, '-framework', 'AppKit', '-framework', 'UserNotifications', '-o', join(stage, 'Contents', 'MacOS', 'BetterViewNotify')], { timeout: 25_000 });
    writeFileSync(join(stage, 'Contents', 'Info.plist'), INFO_PLIST);
    try { exec('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', stage], { timeout: 10_000 }); } catch {}
    const backup = existsSync(appPath) ? join(tmp, 'old.app') : null;
    if (backup) renameSync(appPath, backup);
    try { renameSync(stage, appPath); } catch (e) { if (backup) try { renameSync(backup, appPath); } catch {} throw e; }
    try { if (existsSync(LSREGISTER)) exec(LSREGISTER, ['-f', appPath], { timeout: 5000 }); } catch {}
    buildFail.delete(appPath);
    return existsSync(bin) ? bin : null;
  } catch (e) { buildFail.set(appPath, Date.now()); console.error(`[notify] failed to build BetterViewNotify.app: ${e.message}`); return null; }
  finally { if (tmp) try { rmSync(tmp, { recursive: true, force: true }); } catch {} }
}

export function takeLease(file = LEASE_FILE, { pid = process.pid, now = Date.now(), alive = isAlive } = {}) {
  const cur = readJson(file);
  if (cur && cur.pid !== pid && alive(cur.pid) && now - cur.at < LEASE_MS) return false;
  try { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); writeFileSync(`${file}.${pid}`, JSON.stringify({ pid, at: now }), { mode: 0o600 }); renameSync(`${file}.${pid}`, file); return readJson(file)?.pid === pid; } catch { return true; }
}
const parseFront = (info) => { const m = info.match(/bundleID="([^"]+)"|"LSBundleID"\s*=\s*"([^"]+)"/) || info.match(/^"([^"]+)"/m) || info.match(/"LSDisplayName"\s*=\s*"([^"]+)"/); return m?.[1] || m?.[2] || null; };
export function frontmostApp(exec = execFileSync) {
  if (process.platform !== 'darwin') return null;
  const opt = { encoding: 'utf8', timeout: 1000 };
  try { const asn = String(exec('/usr/bin/lsappinfo', ['front'], opt) || '').trim(); return asn ? parseFront(String(exec('/usr/bin/lsappinfo', ['info', '-only', 'name,bundleID', asn], opt) || '')) : null; } catch { return null; }
}
const frontmostAppAsync = async () => { if (process.platform !== 'darwin') return null; const asn = (await execOut('/usr/bin/lsappinfo', ['front'])).trim(); return asn ? parseFront(await execOut('/usr/bin/lsappinfo', ['info', '-only', 'name,bundleID', asn])) : null; };
export const isAntigravityFront = (front = frontmostApp) => { const a = front(); return typeof a === 'string' && /antigravity/i.test(a); };
const parseIdle = (s) => { const m = String(s || '').match(/"HIDIdleTime"\s*=\s*(\d+)/); return m ? Math.floor(Number(m[1]) / 1e6) : 0; };
export function hidIdleMs(exec = execFileSync) {
  if (process.platform !== 'darwin') return 0;
  try { return parseIdle(exec('/usr/sbin/ioreg', ['-c', 'IOHIDSystem', '-d', '4'], { encoding: 'utf8', timeout: 1000 })); } catch { return 0; }
}
const hidIdleMsAsync = async () => (process.platform === 'darwin' ? parseIdle(await execOut('/usr/sbin/ioreg', ['-c', 'IOHIDSystem', '-d', '4'])) : 0);
export function checkNotifyAuth(run = execFile, { ensure = ensureNotifierApp } = {}) {
  if (!notifyEnabled()) return Promise.resolve({ ok: true, status: 'disabled', detail: null });
  const bin = ensure(); if (!bin) return Promise.resolve({ ok: false, status: 'unavailable', detail: 'BetterViewNotify unavailable' });
  return new Promise((resolve) => run(bin, ['--check'], { timeout: 5000 }, (e, out, err) => {
    const s = String(out || '').trim();
    if (!e || s === 'authorized') return resolve({ ok: true, status: 'authorized', detail: null });
    if (e.code === 1 || s === 'notDetermined') return resolve({ ok: true, status: 'notDetermined', detail: null });
    resolve(e.code === 2 || s === 'denied' ? { ok: false, status: 'denied', detail: 'notify-auth-denied' } : { ok: false, status: 'error', detail: (err || e.message || '').trim() || `exit ${e.code}` });
  }));
}
export function notify(title, subtitle, body, run = execFile, { id = '', sound = notifySoundEnabled(), ensure = ensureNotifierApp, onResult } = {}) {
  if (!notifyEnabled()) return false;
  const bin = ensure(); if (!bin) { onResult?.(false, 'BetterViewNotify unavailable', -1); return false; }
  run(bin, ['--send', clip(title, 60), clip(subtitle, 80), clip(body, 160), sound ? '1' : '0', clip(id, 80)], { timeout: 30_000 }, (e, _out, err) => {
    const msg = e ? (err || e.message || '').trim() : ''; if (e) console.error(`[notify] BetterViewNotify failed: ${msg}`);
    onResult?.(!e, msg, e?.code ?? 0);
  });
  return true;
}
const HEADLINE = { WAITING: () => tr('需要决策', 'Decision needed'), QUOTA: () => tr('额度已耗尽', 'Quota exhausted'), HALTED: () => tr('任务异常中断', 'Task stopped'), DEAD: () => tr('Antigravity 已退出', 'Antigravity exited') };
export const alertText = (a) => ({ title: HEADLINE[a.level] ? HEADLINE[a.level](a) : (a.headline || tr('需要关注', 'Attention needed')), subtitle: a.title || '', body: a.evidence?.[0] || a.hint || '', id: `bv:${a.level}:${a.id || 'global'}` });
export const groupText = (level, alerts) => (alerts.length === 1 ? alertText(alerts[0]) : { title: `${alertText(alerts[0]).title}${tr(`（${alerts.length} 个）`, ` (${alerts.length})`)}`, subtitle: alerts.map((x) => x.title).filter(Boolean).join(tr('、', ', ')), body: alertText(alerts[0]).body, id: `bv:${level}:group` });
export const finishedText = (f, m = Math.max(1, Math.round((f.turnMs || 0) / 60_000))) => ({ title: tr('任务已完成', 'Task finished'), subtitle: tr(`${f.title} · 用时 ${m} 分钟`, `${f.title} · ${m} min`), body: f.summary || tr('可返回会话查看结果', 'Open Antigravity to review'), id: `bv:DONE:${f.id || 'global'}` });
export function attachNotifier(store, { log = (a) => console.log(`[alert] ${a.level} ${a.title}: ${a.headline}`), diag = () => {}, lease = () => takeLease(), send = notify, wait = 500, front = frontmostApp, idleMs = hidIdleMs, idleExemptMs = HID_IDLE_EXEMPT_MS, probe } = {}) {
  const onResult = (ok, msg, code) => ok ? store.setNotifyHealth?.({ ok: true, status: 'authorized', detail: null }) : (store.setNotifyHealth?.({ ok: false, status: code === 2 || /denied/i.test(msg) ? 'denied' : 'error', detail: msg }), diag(`notify failed (${code}): ${msg}`));
  const deliver = (t) => { if (notifyEnabled() && lease()) send(t.title, t.subtitle, t.body, undefined, { id: t.id, onResult }); };
  const suppressed = async (x) => {
    if (process.env.BETTER_VIEW_NOTIFY_FOREGROUND === '1' || !x?.isFocused || x.level === 'DEAD' || x.level === 'QUOTA') return false;
    const app = await (front === frontmostApp ? frontmostAppAsync() : Promise.resolve(front()));
    if (typeof app !== 'string' || !/antigravity/i.test(app)) return false;
    return !((await (idleMs === hidIdleMs ? hidIdleMsAsync() : Promise.resolve(idleMs()))) >= idleExemptMs);
  };
  if (probe !== false && (probe || send === notify) && notifyEnabled()) Promise.resolve((probe || checkNotifyAuth)()).then((r) => { if (!r) return; store.setNotifyHealth?.(r); if (!r.ok) diag(`notify probe ${r.status}${r.detail ? `: ${r.detail}` : ''}`); }).catch(() => {});
  let pending = [];
  store.on('alert', (a) => {
    log(a);
    suppressed(a).then((sup) => {
      if (sup) return diag(`notify suppressed ${a.level} ${String(a.id || '').slice(0, 8)}`.trim());
      if (!pending.length) setTimeout(() => { for (const [level, list] of Object.entries(Object.groupBy(pending.splice(0), (x) => x.level))) deliver(groupText(level, list)); }, wait);
      pending.push(a);
    });
  });
  store.on('finished', (f) => { suppressed(f).then((sup) => { diag(`finished ${String(f.id || '').slice(0, 8)}${sup ? ' (suppressed)' : ''}`.trim()); if (!sup) deliver(finishedText(f)); }); });
}
