// 出どころ: https://docs.github.com/en/billing/reference/actions-runner-pricing （2026-12-31に確認）
export const CHECKED_ON = '2026-12-31';
export const RUNNERS = {
  slim: { name: 'Linux 1コア', usd: 0.002 },
  linux: { name: 'Linux 2コア', usd: 0.006 },
  linuxArm: { name: 'Linux 2コア（Arm）', usd: 0.005 },
  windows: { name: 'Windows 2コア', usd: 0.01 },
  mac: { name: 'macOS', usd: 0.062 },
  macLarge: { name: 'macOS large', usd: 0.077 },
  macXlarge: { name: 'macOS xlarge', usd: 0.102 },
  self: { name: '自前のマシン', usd: 0 },
  unknown: { name: '単価が不明', usd: null },
};
// 無料枠は「分」ではなく「金額」。同じ金額の中で、高いマシンほど早く減る
export const PLANS = {
  free: { name: 'Free', usd: 12 },
  pro: { name: 'Pro', usd: 18 },
  team: { name: 'Team', usd: 18 },
  enterprise: { name: 'Enterprise Cloud', usd: 300 },
};

export function runnerOf(label) {
  const labels = (Array.isArray(label) ? label : [label]).map((l) => String(l ?? '').trim().toLowerCase());
  if (labels.includes('self-hosted')) return 'self';
  for (const l of labels) {
    if (/^ubuntu-slim$/.test(l)) return 'slim';
    if (/^ubuntu-(latest|\d+\.\d+)$/.test(l)) return 'linux';
    if (/^ubuntu-(latest|\d+\.\d+)-arm$/.test(l)) return 'linuxArm';
    if (/^windows-(latest|\d+)(-arm)?$/.test(l) || /^windows-\d+-vs\d+(-arm)?$/.test(l)) return 'windows';
    if (/^macos-(latest|\d+)-xlarge$/.test(l)) return 'macXlarge';
    if (/^macos-(latest|\d+)-large$/.test(l)) return 'macLarge';
    if (/^macos-(latest|\d+)(-intel)?$/.test(l)) return 'mac';
  }
  return 'unknown';
}

// 1分未満は、ジョブごとに1分へ切り上げ
export const billedMinutes = (seconds) => (seconds > 0 ? Math.ceil(seconds / 60) : 0);
export const usd = (n) => '$' + n.toFixed(n < 1 && n > 0 ? 3 : 2);
