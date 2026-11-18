import { formatClock, progressRatio } from '../../lib/elapsed'

// 응답 대기 화면 (시안 p.6). 진행 바는 경과 시간 비율(60초 기준)이며 실제 진행률이 아니다.
// Tool 진행 상황을 실시간으로 보여주지 않는다(동기 JSON 응답).

interface PendingViewProps {
  elapsedMs: number
}

export default function PendingView({ elapsedMs }: PendingViewProps) {
  return (
    <div data-testid="pending-view" className="flex max-w-[680px] flex-col gap-3">
      <p className="flex flex-wrap items-center gap-2">
        <span aria-hidden="true" className="text-k-yellow motion-safe:animate-pulse">
          ⠹
        </span>
        <span className="text-k-yellow">waiting for response</span>
        <span className="text-k-muted">
          POST /api/chat · <span data-testid="pending-clock">{formatClock(elapsedMs)}</span>
        </span>
      </p>
      <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-k-surface">
        <div
          data-testid="pending-bar"
          className="h-full rounded-full bg-k-yellow transition-[width] duration-200"
          style={{ width: `${progressRatio(elapsedMs) * 100}%` }}
        />
      </div>
      <p className="font-kr text-k-muted">
        클러스터를 조회하고 분석하는 중이에요. 최대 약 60초 걸릴 수 있어요.
      </p>
      <p className="font-kr text-k-muted">답변·근거·Tool 호출 이력은 응답이 도착하면 한 번에 출력돼요.</p>
    </div>
  )
}
