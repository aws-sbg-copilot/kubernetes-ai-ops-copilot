import type { NamespaceConfig } from '../../hooks/useNamespaceConfig'
import { namespaceDisplay, type NamespaceTone } from '../../lib/namespaceDisplay'
import ConfigNotice from './ConfigNotice'

interface IdleIntroProps {
  config: NamespaceConfig
  onRetryConfig: () => void
}

const SCOPE_VALUE_CLASS: Record<NamespaceTone, string> = {
  value: 'text-k-yellow',
  pending: 'text-k-muted',
  error: 'text-k-red',
}

export default function IdleIntro({ config, onRetryConfig }: IdleIntroProps) {
  const { text, tone } = namespaceDisplay(config)

  return (
    <div className="flex flex-col gap-7 leading-[1.7]">
      <div className="flex flex-col gap-1">
        <h1 className="text-[18px] font-semibold text-k-text">Kubot · Kubernetes AI Ops Copilot</h1>
        <p className="font-kr text-k-muted">
          실제 클러스터를 조회해서, 근거와 함께 장애 원인을 설명합니다.
        </p>
      </div>

      <ConfigNotice config={config} onRetry={onRetryConfig} />

      <dl className="grid grid-cols-[72px_1fr] gap-x-4 gap-y-1">
        <dt className="text-k-muted">scope</dt>
        <dd>
          namespace=
          <span data-testid="scope-namespace" className={SCOPE_VALUE_CLASS[tone]}>
            {text}
          </span>{' '}
          · single cluster
        </dd>
        <dt className="text-k-muted">mode</dt>
        <dd>
          <span className="text-k-blue">read-only</span> — observe · analyze · explain
        </dd>
        <dt className="text-k-muted">tools</dt>
        <dd>list_pods · get_pod · get_pod_logs · list_events · get_deployment · get_replicasets</dd>
        <dt className="text-k-muted">wait</dt>
        <dd className="font-kr">응답까지 최대 약 60초</dd>
      </dl>
    </div>
  )
}
