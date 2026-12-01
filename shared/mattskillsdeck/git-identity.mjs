// Public Git identity only. Hosts retain reads, refresh, and all write decisions.
export function createGitIdentity(React) {
  const h = React.createElement
  return function GitIdentity({ name, nameTip, branch, branchTip, oid, sync, syncTip,
    path, pathTip, readAt, basis, basisTip, onReload, reloadLabel = '重新读取', loading = false }) {
    return h('div', { className: 'msd-git-identity', 'data-msd-git-identity': 1, 'data-vc-identity': 1 },
      h('div', { className: 'msd-git-identity-main' },
        h('strong', { 'data-vc-worktree': 1, title: nameTip || undefined }, String(name || 'Git')),
        branch ? h('span', { 'data-vc-branch': 1, title: branchTip || undefined }, String(branch)) : null,
        oid ? h('span', { className: 'dsws-vc-mono' }, String(oid)) : null,
        sync ? h('span', { 'data-vc-sync': 1, title: syncTip || undefined }, String(sync)) : null),
      path || readAt || basis || onReload ? h('div', { className: 'msd-git-identity-meta', 'data-vc-readat': 1 },
        path ? h('span', { 'data-vc-path': 1, title: pathTip || String(path) }, String(path)) : null,
        readAt ? h('span', null, String(readAt)) : null,
        basis ? h('span', { 'data-vc-basis': 1, title: basisTip || undefined }, String(basis)) : null,
        onReload ? h('button', { type: 'button', className: 'dsws-btn', 'data-vc-reload': 1,
          disabled: loading, onClick: onReload }, reloadLabel) : null) : null)
  }
}
