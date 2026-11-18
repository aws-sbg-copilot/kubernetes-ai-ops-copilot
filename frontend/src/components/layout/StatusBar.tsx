import type { NamespaceConfig } from '../../hooks/useNamespaceConfig'
import type { ChatStatus, StatusTone } from '../../lib/chatOutcome'
import { PUBLIC_MODE_LABEL } from '../../lib/namespaceDisplay'

interface StatusBarProps {
  config: NamespaceConfig
  /** 질문 처리 상태 (running 8s, answered 12.4s, error 502 …). 없으면 idle */
  chat?: ChatStatus | null
}

// 하단 상태 줄 (시안 p.1~20 하단).
// - config가 준비되지 않았으면(조회 중·실패·공개 모드) config 상태를 보여준다.
// - 준비됐으면 질문 처리 상태를 보여준다.
const CONFIG_STATE: Record<Exclude<NamespaceConfig['status'], 'ready'>, ChatStatus> = {
  loading: { text: 'loading config', tone: 'running', detail: 'GET /api/config' },
  error: { text: 'config error', tone: 'error', detail: 'GET /api/config' },
  public: { text: PUBLIC_MODE_LABEL, tone: 'muted', detail: 'GET /api/config → 403' },
}

const IDLE: ChatStatus = { text: 'idle', tone: 'muted', detail: null }

const TONE_CLASS: Record<StatusTone, string> = {
  muted: 'text-k-muted',
  running: 'text-k-yellow',
  success: 'text-k-green',
  warning: 'text-k-yellow',
  error: 'text-k-red',
}

export default function StatusBar({ config, chat = null }: StatusBarProps) {
  const namespace = config.status === 'ready' ? config.namespace : '—'
  const state = config.status === 'ready' ? (chat ?? IDLE) : CONFIG_STATE[config.status]
  // 공개 모드는 오류처럼 보이지 않게 파란색 (공개 데모 시안)
  const toneClass = config.status === 'public' ? 'text-k-blue' : TONE_CLASS[state.tone]

  return (
    <footer className="flex min-h-[28px] flex-wrap items-center justify-between gap-3 border-t border-k-line bg-k-surface px-4 py-1 text-[12px] text-k-muted">
      <span data-testid="status-bar">
        <span className="text-k-green">[kubot]</span> ns:{namespace} │ read-only │{' '}
        <span className={toneClass}>{state.text}</span>
      </span>
      {state.detail && <span data-testid="status-detail">{state.detail}</span>}
    </footer>
  )
}
