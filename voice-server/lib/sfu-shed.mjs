// Real-resource LiveKit SFU load-shedding controller (zero dependencies).
// Uses Linux /proc/{stat,meminfo,net/dev} deltas with sustain/cooldown hysteresis
// and gradual smallest-room-first shedding so P2P fallback only activates under
// genuine server saturation and never flaps mid-call.

import fs from 'node:fs';
import os from 'node:os';

export function parseProcStat(text) {
  const line = String(text || '').split('\n').find((l) => l.startsWith('cpu '));
  if (!line) return null;
  const parts = line.trim().split(/\s+/).slice(1, 9).map(Number);
  if (parts.length < 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const idle = (parts[3] || 0) + (parts[4] || 0);
  const total = parts.reduce((a, b) => a + b, 0);
  return { idle, total };
}

export function parseMemAvailableMb(text) {
  const m = String(text || '').match(/^MemAvailable:\s+(\d+)\s+kB$/m);
  if (!m) return null;
  return Math.round((Number(m[1]) / 1024) * 10) / 10;
}

export function parseProcNetDevTxBytes(text, iface = '') {
  const wanted = String(iface || '').trim();
  let bestBytes = -1;
  let bestIface = '';
  for (const raw of String(text || '').split('\n')) {
    const colon = raw.indexOf(':');
    if (colon < 0) continue;
    const name = raw.slice(0, colon).trim();
    if (!name || name === 'lo') continue;
    if (wanted && name !== wanted) continue;
    if (!wanted && /^(docker|br-|veth|virbr|tun|tap)/i.test(name)) continue;
    const cols = raw.slice(colon + 1).trim().split(/\s+/);
    const txBytes = Number(cols[8]);
    if (!Number.isFinite(txBytes)) continue;
    if (wanted) return { iface: name, txBytes };
    if (txBytes > bestBytes) {
      bestBytes = txBytes;
      bestIface = name;
    }
  }
  return bestBytes >= 0 ? { iface: bestIface, txBytes: bestBytes } : null;
}

export function createHostTelemetrySampler({ iface = process.env.DLP_NET_IFACE || '' } = {}) {
  let prevStat = null;
  let prevNet = null;
  let prevTs = 0;
  let pinnedIface = String(iface || '').trim();

  return function readMetrics() {
    const now = Date.now();
    let cpuPct = null;
    let txMbps = null;
    let memAvailMb = Math.round((os.freemem() / 1048576) * 10) / 10;
    let detectedIface = pinnedIface;

    try {
      const stat = parseProcStat(fs.readFileSync('/proc/stat', 'utf8'));
      if (stat && prevStat) {
        const dTotal = stat.total - prevStat.total;
        const dIdle = stat.idle - prevStat.idle;
        if (dTotal > 0 && dIdle >= 0 && dIdle <= dTotal) {
          cpuPct = Math.round((((dTotal - dIdle) / dTotal) * 100) * 10) / 10;
        }
      }
      if (stat) prevStat = stat;
    } catch {}

    try {
      const mem = parseMemAvailableMb(fs.readFileSync('/proc/meminfo', 'utf8'));
      if (mem !== null) memAvailMb = mem;
    } catch {}

    try {
      const net = parseProcNetDevTxBytes(fs.readFileSync('/proc/net/dev', 'utf8'), pinnedIface);
      if (net) {
        if (!pinnedIface) pinnedIface = net.iface;
        detectedIface = net.iface;
        if (prevNet && prevNet.iface === net.iface && prevTs > 0 && now > prevTs) {
          const dBytes = net.txBytes - prevNet.txBytes;
          const dtSec = (now - prevTs) / 1000;
          if (dBytes >= 0 && dtSec > 0.2) {
            txMbps = Math.round(((dBytes * 8) / 1_000_000 / dtSec) * 10) / 10;
          }
        }
        prevNet = net;
      }
    } catch {}

    prevTs = now;
    return { cpuPct, txMbps, memAvailMb, iface: detectedIface };
  };
}

export function createShedController(opts = {}) {
  const cfg = {
    enterCpuPct: Number(opts.enterCpuPct ?? 82),
    exitCpuPct: Number(opts.exitCpuPct ?? 62),
    enterTxMbps: Number(opts.enterTxMbps ?? 80),
    exitTxMbps: Number(opts.exitTxMbps ?? 55),
    enterMemMb: Number(opts.enterMemMb ?? 350),
    exitMemMb: Number(opts.exitMemMb ?? 600),
    enterUsers: Number(opts.enterUsers ?? 140),
    exitUsers: Number(opts.exitUsers ?? 112),
    enterStrikes: Math.max(1, Number(opts.enterStrikes ?? 3)),
    exitStrikes: Math.max(1, Number(opts.exitStrikes ?? 6)),
    screenThreshold: Math.max(2, Number(opts.screenThreshold ?? 3)),
    maxRoomsPerWave: Math.max(1, Number(opts.maxRoomsPerWave ?? 2)),
  };

  let active = false;
  let reason = '';
  let overloadStreak = 0;
  let healthyStreak = 0;
  let lastMetrics = { cpuPct: null, txMbps: null, memAvailMb: null, sfuUsers: 0 };

  function sample(metrics = {}) {
    const cpuPct = typeof metrics.cpuPct === 'number' && Number.isFinite(metrics.cpuPct) ? metrics.cpuPct : null;
    const txMbps = typeof metrics.txMbps === 'number' && Number.isFinite(metrics.txMbps) ? metrics.txMbps : null;
    const memAvailMb = typeof metrics.memAvailMb === 'number' && Number.isFinite(metrics.memAvailMb) ? metrics.memAvailMb : null;
    const sfuUsers = Math.max(0, Number(metrics.sfuUsers) || 0);
    lastMetrics = { cpuPct, txMbps, memAvailMb, sfuUsers };

    const overloadReasons = [];
    if (cpuPct !== null && cpuPct >= cfg.enterCpuPct) overloadReasons.push(`cpu:${cpuPct}%`);
    if (txMbps !== null && txMbps >= cfg.enterTxMbps) overloadReasons.push(`tx:${txMbps}Mbps`);
    if (memAvailMb !== null && memAvailMb <= cfg.enterMemMb) overloadReasons.push(`mem:${memAvailMb}MB`);
    if (sfuUsers >= cfg.enterUsers) overloadReasons.push(`users:${sfuUsers}`);

    const allHealthy = (
      (cpuPct === null || cpuPct <= cfg.exitCpuPct) &&
      (txMbps === null || txMbps <= cfg.exitTxMbps) &&
      (memAvailMb === null || memAvailMb >= cfg.exitMemMb) &&
      sfuUsers <= cfg.exitUsers
    );

    let changed = false;
    if (overloadReasons.length > 0) {
      overloadStreak++;
      healthyStreak = 0;
      reason = overloadReasons.join('+');
      if (!active && overloadStreak >= cfg.enterStrikes) {
        active = true;
        changed = true;
      }
    } else if (allHealthy) {
      healthyStreak++;
      overloadStreak = 0;
      if (active && healthyStreak >= cfg.exitStrikes) {
        active = false;
        reason = '';
        changed = true;
      }
    } else {
      // Hysteresis deadband: hold current state without flapping.
      overloadStreak = 0;
      healthyStreak = 0;
    }

    return {
      active,
      reason,
      overloadReasons,
      changed,
      shouldShedWave: active && overloadReasons.length > 0,
      metrics: lastMetrics,
    };
  }

  function pickRoomsToShed(rooms, limit = cfg.maxRoomsPerWave) {
    return (Array.isArray(rooms) ? rooms : [])
      .filter((r) => (
        r &&
        r.topology === 'sfu' &&
        r.allSfuCapable &&
        r.memberCount >= 2 &&
        r.memberCount <= 4 &&
        !(r.hasShare && r.memberCount >= cfg.screenThreshold)
      ))
      .sort((a, b) => (
        Number(Boolean(a.hasShare)) - Number(Boolean(b.hasShare)) ||
        a.memberCount - b.memberCount ||
        String(a.id).localeCompare(String(b.id))
      ))
      .slice(0, Math.max(1, limit))
      .map((r) => r.id);
  }

  return {
    cfg,
    sample,
    pickRoomsToShed,
    getState: () => ({ active, reason, overloadStreak, healthyStreak, metrics: lastMetrics }),
  };
}
