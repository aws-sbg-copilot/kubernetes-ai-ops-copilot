import type { NamespaceConfig } from '../../hooks/useNamespaceConfig'
import { PUBLIC_MODE_LABEL } from '../../lib/namespaceDisplay'

interface StatusBarProps {
  config: NamespaceConfig
}

// 하단 상태 줄. Namespace 조회 전·실패·공개 모드에서 ns:— 와 config 상태를 보여준다 (시안 p.1·p.2, 공개 데모 시안).
// 질문 처리 상태(running 등)는 이슈 8에서 연결한다.
const STATE: Record<NamespaceConfig['status'], { text: string; className: string; detail: string | null }> = {
  loading: { text: 'loading config', className: 'text-k-yellow', detail: 'GET /api/config' },
  error: { text: 'config error', className: 'text-k-red', detail: 'GET /api/config' },
  public: { text: PUBLIC_MODE_LABEL, className: 'text-k-blue', detail: 'GET /api/config → 403' },
  ready: { text: 'idle', className: 'text-k-muted', detail: null },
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
      {state.detail && <span data-testid="status-detail">{state.detail}</span>}
    </footer>
  )
}
