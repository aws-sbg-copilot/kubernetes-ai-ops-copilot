import type { NamespaceConfig } from '../../hooks/useNamespaceConfig'
import { namespaceDisplay, PUBLIC_MODE_LABEL, type NamespaceTone } from '../../lib/namespaceDisplay'
import ConfigNotice from './ConfigNotice'

interface IdleIntroProps {
  config: NamespaceConfig
  onRetryConfig: () => void
}

const SCOPE_VALUE_CLASS: Record<NamespaceTone, string> = {
  value: 'text-k-yellow',
  pending: 'text-k-muted',
  error: 'text-k-red',
  muted: 'text-k-muted',
}

// 데모 게임 이름 (공개 데모 시안 기준)
const GAME_NAME = 'CELLVERSE'

const MODE_ROW = (
  <>
    <dt className="text-k-muted">mode</dt>
    <dd>
      <span className="text-k-blue">read-only</span> — observe · analyze · explain
    </dd>
  </>
)

function AnalysisRows({ config }: { config: NamespaceConfig }) {
  const { text, tone } = namespaceDisplay(config)
  return (
    <>
      <dt className="text-k-muted">scope</dt>
      <dd>
        namespace=
        <span data-testid="scope-namespace" className={SCOPE_VALUE_CLASS[tone]}>
          {text}
        </span>{' '}
        · single cluster
      </dd>
      {MODE_ROW}
      <dt className="text-k-muted">tools</dt>
      <dd>list_pods · get_pod · get_pod_logs · list_events · get_deployment · get_replicasets</dd>
      <dt className="text-k-muted">wait</dt>
      <dd className="font-kr">응답까지 최대 약 60초</dd>
    </>
  )
}

// 공개 데모 모드: Namespace·Tool 대신 공개 범위와 게임 안내를 보여준다 (공개 데모 시안).
function PublicRows() {
  return (
    <>
      <dt className="text-k-muted">scope</dt>
      <dd data-testid="scope-public">
        {PUBLIC_MODE_LABEL} · <span className="font-kr">AI 진단 비활성</span>
      </dd>
      {MODE_ROW}
      <dt className="text-k-muted">game</dt>
      <dd>
        {GAME_NAME} · <span className="font-kr">새 탭에서 열려요</span>
      </dd>
      <dt className="text-k-muted">ai</dt>
      <dd className="font-kr">비공개 시연(port-forward)에서만 사용 가능</dd>
    </>
  )
}

export default function IdleIntro({ config, onRetryConfig }: IdleIntroProps) {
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
        {config.status === 'public' ? <PublicRows /> : <AnalysisRows config={config} />}
      </dl>
    </div>
  )
}
