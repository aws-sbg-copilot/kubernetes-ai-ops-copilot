import type { NamespaceConfig } from '../../hooks/useNamespaceConfig'
import { namespaceDisplay, PUBLIC_MODE_LABEL, type NamespaceTone } from '../../lib/namespaceDisplay'
import GameLink from './GameLink'

interface HeaderProps {
  config: NamespaceConfig
}

const VALUE_CLASS: Record<NamespaceTone, string> = {
  value: 'text-k-text',
  pending: 'text-k-yellow',
  error: 'text-k-red',
  muted: 'text-k-muted',
}

const CHIP = 'cursor-default rounded border px-2 py-[3px] text-k-muted select-text'

function NamespaceChip({ config }: HeaderProps) {
  const { text, tone } = namespaceDisplay(config)
  // 정보 표시용 칩. 버튼이 아니며 선택·변경할 수 없다. 화면 문구는 시안의 "namespace:",
  // 보조기술·툴팁에는 "Current Namespace"로 의미를 전한다 (docs/contracts.md 2.8).
  return (
    <span
      data-testid="namespace-chip"
      data-status={config.status}
      title={`Current Namespace: ${text}`}
      className={`${CHIP} ${tone === 'error' ? 'border-k-red/60' : 'border-k-line-strong'}`}
    >
      <span className="sr-only">Current Namespace: </span>
      <span aria-hidden="true">namespace: </span>
      <span data-testid="namespace-value" className={VALUE_CLASS[tone]}>
        {text}
      </span>
    </span>
  )
}

// 공개 데모 모드에서는 Namespace 대신 모드를 보여준다 (공개 데모 시안).
function ModeChip() {
  return (
    <span
      data-testid="mode-chip"
      title="공개 데모 모드: AI 진단 비활성"
      className={`${CHIP} border-k-line-strong`}
    >
      mode: <span className="text-k-text">{PUBLIC_MODE_LABEL}</span>
    </span>
  )
}

export default function Header({ config }: HeaderProps) {
  return (
    <header className="flex min-h-[46px] flex-wrap items-center justify-between gap-3 border-b border-k-line px-5 py-2">
      <div className="flex items-center gap-3">
        <span className="font-semibold text-k-green">▍kubot</span>
        <span className="text-[13px] text-k-muted">kubernetes ai ops copilot</span>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <GameLink variant="chip" />
        {config.status === 'public' ? <ModeChip /> : <NamespaceChip config={config} />}
        <span className="rounded border border-k-line-strong px-2 py-[3px] text-k-blue">
          read-only
        </span>
      </div>
    </header>
  )
}
