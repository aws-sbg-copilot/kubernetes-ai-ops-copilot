import type { NamespaceConfig } from '../../hooks/useNamespaceConfig'
import PublicModeNotice from './PublicModeNotice'

// Namespace 조회 상태 안내 (소개 화면 제목 아래).
// - loading: "⠹ Namespace 확인 중... GET /api/config" (시안 p.1)
// - error:   빨간 박스 + "↻ 다시 시도" (시안 p.2)
// - public:  파란 안내 박스 + 데모 게임 버튼 (공개 데모 시안). 오류처럼 보이지 않게 빨간색을 쓰지 않는다.
// - ready:   표시하지 않음

interface ConfigNoticeProps {
  config: NamespaceConfig
  onRetry: () => void
}

export default function ConfigNotice({ config, onRetry }: ConfigNoticeProps) {
  switch (config.status) {
    case 'ready':
      return null

    case 'loading':
      return (
        <p role="status" data-testid="config-notice" data-status="loading" className="flex items-center gap-2">
          <span aria-hidden="true" className="text-k-yellow motion-safe:animate-pulse">
            ⠹
          </span>
          <span className="font-kr text-k-yellow">Namespace 확인 중...</span>
          <span className="text-[12px] text-k-muted">GET /api/config</span>
        </p>
      )

    case 'public':
      return <PublicModeNotice testId="config-notice" />

    case 'error':
      return (
        <div
          role="alert"
          data-testid="config-notice"
          data-status="error"
          className="flex flex-wrap items-center justify-between gap-4 rounded border border-k-red/50 bg-k-red/10 px-5 py-4"
        >
          <div className="flex flex-col gap-1 font-kr">
            <p className="font-semibold text-k-red">
              <span aria-hidden="true">✗ </span>Namespace 정보를 불러올 수 없습니다.
            </p>
            <p className="text-k-text">설정을 불러와야 질문을 보낼 수 있어요.</p>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="min-h-11 cursor-pointer rounded border border-k-red px-4 font-kr text-[13px] text-k-red hover:bg-k-red/10"
          >
            <span aria-hidden="true">↻ </span>다시 시도
          </button>
        </div>
      )
  }
}
