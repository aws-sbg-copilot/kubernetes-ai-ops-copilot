import { useId } from 'react'
import type { ToolCall } from '../../api/types'
import SectionHeading from './SectionHeading'

// 서버가 실제로 실행한 Tool 호출 이력(tool_calls)을 순서대로 표시한다.
// - 응답 status(answered / insufficient_evidence / error)와 무관하게 받은 배열을 그대로 보여준다(5xx도 보존).
// - 같은 Tool을 여러 번 호출했으면 각각 한 줄씩 표시한다(합치지 않음).
// - error 호출은 색·아이콘·글자 모두 success와 다르게 표시한다.
// - 빈 배열이면 영역(제목 포함)을 만들지 않는다.

interface ToolCallListProps {
  toolCalls: ToolCall[]
}

export default function ToolCallList({ toolCalls }: ToolCallListProps) {
  const headingId = useId()
  if (toolCalls.length === 0) return null

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <SectionHeading id={headingId}>tool_calls ({toolCalls.length})</SectionHeading>
      <ol className="flex flex-col gap-1">
        {toolCalls.map((call, i) => (
          // 중복 호출이 있을 수 있어 index를 key로 쓴다. 목록은 응답 단위로 고정이라 순서가 바뀌지 않는다.
          <li
            key={i}
            data-testid="tool-call"
            data-status={call.status}
            className="grid grid-cols-[40px_minmax(0,220px)_auto] items-center gap-x-2"
          >
            <span className="text-k-muted">{String(i + 1).padStart(2, '0')}</span>
            <span className="break-all text-k-blue">{call.tool}</span>
            <ToolStatus status={call.status} />
          </li>
        ))}
      </ol>
    </section>
  )
}

function ToolStatus({ status }: { status: ToolCall['status'] }) {
  if (status === 'error') {
    return <span className="font-semibold text-k-red">✗ error</span>
  }
  return <span className="text-k-green">✓ success</span>
}
