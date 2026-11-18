import { errorLine, type FinishedResult } from '../../lib/chatOutcome'

// 오류 결과 한 줄 (시안 p.12~20 첫 줄): 빨간 배지 "✗ error · CODE" + 회색 "HTTP xxx · n.ns".
// 오류별 안내 박스·다시 시도는 ErrorNotice, trace_id 등은 ResultDetails가 표시한다.

interface ErrorResultLineProps {
  result: FinishedResult
  elapsedMs: number
}

export default function ErrorResultLine({ result, elapsedMs }: ErrorResultLineProps) {
  const line = errorLine(result, elapsedMs)
  if (!line) return null
  return (
    <div data-testid="error-line" data-kind={result.kind} className="flex flex-wrap items-center gap-3">
      <span className="rounded border border-k-red/50 bg-k-red/10 px-2 py-[3px] font-semibold text-k-red">
        {line.badge}
      </span>
      <span className="text-[13px] text-k-muted">{line.meta}</span>
    </div>
  )
}
