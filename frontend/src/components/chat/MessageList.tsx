import { Fragment, useEffect, useRef } from 'react'
import type { Turn } from '../../hooks/useChat'
import AnswerView from './AnswerView'
import ErrorNotice from './ErrorNotice'
import ErrorResultLine from './ErrorResultLine'
import PendingView from './PendingView'
import PublicModeNotice from './PublicModeNotice'
import ResultDetails from './ResultDetails'

// 질문-결과 쌍(turn) 목록 (시안 p.6~11). 이전 turn이 위에 남고 새 turn이 아래에 붙는다.
// 새 질문을 보내거나 결과가 도착하면 마지막 turn으로 스크롤한다.

interface MessageListProps {
  turns: Turn[]
  /** 진행 중 turn의 경과 시간 (App에서 한 번만 측정) */
  pendingElapsedMs: number
  /** 마지막 turn의 오류 "다시 시도". 없으면(요청 중·전송 불가) 버튼을 그리지 않는다. 이전 turn에는 주지 않는다. */
  onRetry?: (turn: Turn) => void
}

export default function MessageList({ turns, pendingElapsedMs, onRetry }: MessageListProps) {
  const lastRef = useRef<HTMLLIElement>(null)
  const last = turns.at(-1)

  useEffect(() => {
    const item = lastRef.current
    if (item) scrollToItem(item)
  }, [last?.id, last?.status])

  return (
    <ol className="flex flex-col gap-12">
      {turns.map((turn, i) => (
        <Fragment key={turn.id}>
          {i > 0 && <li aria-hidden="true" className="h-px bg-k-line" />}
          <li
            ref={i === turns.length - 1 ? lastRef : undefined}
            data-testid="turn"
            data-status={turn.status}
            className="flex scroll-mt-4 flex-col gap-6"
          >
            <p className="flex flex-wrap gap-2.5">
              <span className="font-semibold text-k-green">{turn.namespace}@kubot:~$</span>
              <span data-testid="turn-question" className="font-kr whitespace-pre-wrap text-k-text">
                {turn.question}
              </span>
            </p>
            <TurnBody
              turn={turn}
              pendingElapsedMs={pendingElapsedMs}
              onRetry={onRetry && i === turns.length - 1 ? () => onRetry(turn) : undefined}
            />
          </li>
        </Fragment>
      ))}
    </ol>
  )
}

// 결과 영역(data-scroll-root)만 스크롤한다. scrollIntoView는 바깥 페이지까지 움직이므로 쓰지 않는다.
const SCROLL_MARGIN_PX = 16

function scrollToItem(item: HTMLElement) {
  const root = item.closest<HTMLElement>('[data-scroll-root]')
  if (!root) return
  const top = root.scrollTop + item.getBoundingClientRect().top - root.getBoundingClientRect().top - SCROLL_MARGIN_PX
  root.scrollTo?.({ top: Math.max(0, top), behavior: 'smooth' })
}

interface TurnBodyProps {
  turn: Turn
  pendingElapsedMs: number
  onRetry?: () => void
}

function TurnBody({ turn, pendingElapsedMs, onRetry }: TurnBodyProps) {
  if (turn.status === 'loading') return <PendingView elapsedMs={pendingElapsedMs} />

  const { result, elapsedMs } = turn
  if (result.kind === 'ok') {
    return (
      <div className="flex flex-col gap-6">
        <AnswerView response={result.response} elapsedMs={elapsedMs} />
        <ResultDetails response={result.response} />
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-6">
      <ErrorResultLine result={result} elapsedMs={elapsedMs} />
      {result.kind === 'public_disabled' ? (
        <PublicModeNotice testId="error-notice" />
      ) : (
        <ErrorNotice result={result} onRetry={onRetry} />
      )}
      {/* Agent 오류 응답의 tool_calls·evidence·trace_id는 그대로 보여준다 (프론트 자체 오류에는 없음) */}
      {result.kind === 'agent_error' && <ResultDetails response={result.response} />}
    </div>
  )
}
