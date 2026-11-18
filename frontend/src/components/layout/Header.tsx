import type { NamespaceConfig } from '../../hooks/useNamespaceConfig'
import { namespaceDisplay, type NamespaceTone } from '../../lib/namespaceDisplay'

interface HeaderProps {
  config: NamespaceConfig
}

const VALUE_CLASS: Record<NamespaceTone, string> = {
  value: 'text-k-text',
  pending: 'text-k-yellow',
  error: 'text-k-red',
}

export default function Header({ config }: HeaderProps) {
  const { text, tone } = namespaceDisplay(config)

  return (
    <header className="flex min-h-[46px] flex-wrap items-center justify-between gap-3 border-b border-k-line px-5 py-2">
      <div className="flex items-center gap-3">
        <span className="font-semibold text-k-green">▍kubot</span>
        <span className="text-[13px] text-k-muted">kubernetes ai ops copilot</span>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        {/* 정보 표시용 칩. 버튼이 아니며 선택·변경할 수 없다. 화면 문구는 시안의 "namespace:",
            보조기술·툴팁에는 "Current Namespace"로 의미를 전한다 (docs/contracts.md 2.8). */}
        <span
          data-testid="namespace-chip"
          data-status={config.status}
          title={`Current Namespace: ${text}`}
          className={`cursor-default rounded border px-2 py-[3px] text-k-muted select-text ${
            tone === 'error' ? 'border-k-red/60' : 'border-k-line-strong'
          }`}
        >
          <span className="sr-only">Current Namespace: </span>
          <span aria-hidden="true">namespace: </span>
          <span data-testid="namespace-value" className={VALUE_CLASS[tone]}>
            {text}
          </span>
        </span>
        <span className="rounded border border-k-line-strong px-2 py-[3px] text-k-blue">
          read-only
        </span>
      </div>
    </header>
  )
}
