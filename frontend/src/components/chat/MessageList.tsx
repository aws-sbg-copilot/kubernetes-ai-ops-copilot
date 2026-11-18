import { Fragment, useEffect, useRef } from 'react'
import type { Turn } from '../../hooks/useChat'
import AnswerView from './AnswerView'
import ErrorResultLine from './ErrorResultLine'
import PendingView from './PendingView'
import ResultDetails from './ResultDetails'

// 질문-결과 쌍(turn) 목록 (시안 p.6~11). 이전 turn이 위에 남고 새 turn이 아래에 붙는다.
// 새 질문을 보내거나 결과가 도착하면 마지막 turn으로 스크롤한다.

interface MessageListProps {
  turns: Turn[]
  /** 진행 중 turn의 경과 시간 (App에서 한 번만 측정) */
  pendingElapsedMs: number
}

export default function MessageList({ turns, pendingElapsedMs }: MessageListProps) {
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
            <TurnBody turn={turn} pendingElapsedMs={pendingElapsedMs} />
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

function TurnBody({ turn, pendingElapsedMs }: { turn: Turn; pendingElapsedMs: number }) {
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
  return <ErrorResultLine result={result} elapsedMs={elapsedMs} />
}
