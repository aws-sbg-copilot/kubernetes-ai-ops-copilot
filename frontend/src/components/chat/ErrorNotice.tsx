import { errorGuide, type GuidedErrorResult } from '../../lib/errorGuide'

// 오류 결과 안내 박스 (FE-09): 제목(서버 answer 또는 프론트 고정 문구) + 안내 + 다시 시도.
// - 문구는 텍스트 노드로만 렌더한다(HTML 주입 금지). 프록시 HTML·error.message·검증 오류 목록은 보여주지 않는다.
// - onRetry가 없으면(이전 turn, 요청 중, 전송 불가) 버튼을 그리지 않는다.
// - 재시도할 수 없는 오류(VALIDATION_ERROR, FORBIDDEN_NAMESPACE)는 버튼이 없다.

interface ErrorNoticeProps {
  result: GuidedErrorResult
  onRetry?: () => void
}

export default function ErrorNotice({ result, onRetry }: ErrorNoticeProps) {
  const guide = errorGuide(result)
  const warning = guide.tone === 'warning'
  const color = warning ? 'text-k-yellow' : 'text-k-red'

  return (
    <div
      data-testid="error-notice"
      data-tone={guide.tone}
      className={`flex flex-wrap items-center justify-between gap-4 rounded border px-5 py-4 ${
        warning ? 'border-k-yellow/50 bg-k-yellow/10' : 'border-k-red/50 bg-k-red/10'
      }`}
    >
      <div className="flex min-w-0 flex-col gap-1 font-kr">
        <p data-testid="error-title" className={`font-semibold break-words whitespace-pre-wrap ${color}`}>
          <span aria-hidden="true">{warning ? '! ' : '✗ '}</span>
          {guide.title}
        </p>
        {guide.hints.map((hint) => (
          <p key={hint} className="text-k-text-2">
            {hint}
          </p>
        ))}
      </div>
      {guide.retryable && onRetry && (
        <button
          type="button"
          onClick={onRetry}
          aria-label="같은 질문 다시 보내기"
          className={`min-h-11 cursor-pointer rounded border px-4 font-kr text-[13px] ${
            warning ? 'border-k-yellow text-k-yellow hover:bg-k-yellow/10' : 'border-k-red text-k-red hover:bg-k-red/10'
          }`}
        >
          <span aria-hidden="true">↻ </span>다시 시도
        </button>
      )}
    </div>
  )
}
