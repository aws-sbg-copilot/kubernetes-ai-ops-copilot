import type { NamespaceConfig } from '../../hooks/useNamespaceConfig'

interface StatusBarProps {
  config: NamespaceConfig
}

// 하단 상태 줄. Namespace 조회 전·실패 시 ns:— 와 config 상태를 보여준다 (시안 p.1·p.2).
// 질문 처리 상태(running 등)는 이슈 8에서 연결한다.
const STATE: Record<NamespaceConfig['status'], { text: string; className: string }> = {
  loading: { text: 'loading config', className: 'text-k-yellow' },
  error: { text: 'config error', className: 'text-k-red' },
  forbidden: { text: 'config error', className: 'text-k-red' },
  ready: { text: 'idle', className: 'text-k-muted' },
}

export default function StatusBar({ config }: StatusBarProps) {
  const namespace = config.status === 'ready' ? config.namespace : '—'
  const state = STATE[config.status]

  return (
    <footer className="flex min-h-[28px] flex-wrap items-center justify-between gap-3 border-t border-k-line bg-k-surface px-4 py-1 text-[12px] text-k-muted">
      <span data-testid="status-bar">
        <span className="text-k-green">[kubot]</span> ns:{namespace} │ read-only │{' '}
        <span className={state.className}>{state.text}</span>
      </span>
      {config.status !== 'ready' && <span>GET /api/config</span>}
    </footer>
  )
}
