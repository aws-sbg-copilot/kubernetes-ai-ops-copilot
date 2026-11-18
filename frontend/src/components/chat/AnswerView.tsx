import { useId } from 'react'
import type { AnalysisChatResponse } from '../../api/types'

// HTTP 200 분석 결과(answered / insufficient_evidence)의 상태 배지와 answer를 표시한다.
// - answer는 텍스트 노드로만 렌더한다(HTML 주입 금지). 줄바꿈은 whitespace-pre-wrap으로 유지한다.
// - 관측 사실/가능한 원인/권장 조치는 answer 안의 자연어라 파싱하지 않고 단일 섹션으로 보여준다.
// - answered는 "장애 확정"이 아니라 "질문에 답했다"는 뜻이다(정상 조회도 answered).
// - insufficient_evidence는 녹색·✓ 등 확정 진단처럼 보이는 표현을 쓰지 않는다.
// - 경과 시간·tool_calls·evidence 목록·trace_id는 이 컴포넌트 범위 밖이다(경과 시간은 이슈 8).

interface AnswerViewProps {
  response: AnalysisChatResponse
}

export default function AnswerView({ response }: AnswerViewProps) {
  const insufficient = response.status === 'insufficient_evidence'
  const headingId = useId()

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge insufficient={insufficient} />
        <span className="text-[13px] text-k-muted">
          HTTP 200 · {response.tool_calls.length} tool calls · {response.evidence.length} evidence
        </span>
      </div>

      {insufficient && (
        <div
          role="note"
          aria-label="원인 미확정 안내"
          className="rounded border border-k-yellow/50 bg-k-yellow/10 px-4 py-3 font-kr"
        >
          <p className="font-semibold text-k-yellow">! 확인된 정보만으로는 원인을 확정할 수 없어요</p>
          <p className="text-k-text-2">아래 내용은 진단 결과가 아니라, 조회로 확인된 정보의 요약이에요.</p>
        </div>
      )}

      <section aria-labelledby={headingId} className="flex flex-col gap-2">
        <SectionHeading id={headingId}>answer</SectionHeading>
        <p
          data-testid="answer-text"
          className="font-kr leading-[1.7] break-words whitespace-pre-wrap text-k-text"
        >
          {response.answer}
        </p>
      </section>
    </div>
  )
}

function StatusBadge({ insufficient }: { insufficient: boolean }) {
  if (insufficient) {
    return (
      <span
        data-testid="status-badge"
        className="rounded border border-k-yellow/50 bg-k-yellow/10 px-2 py-[3px] font-semibold text-k-yellow"
      >
        ! insufficient_evidence
      </span>
    )
  }
  return (
    <span
      data-testid="status-badge"
      className="rounded border border-k-green/40 bg-k-green/10 px-2 py-[3px] font-semibold text-k-green"
    >
      ✓ answered
    </span>
  )
}

// 회색 구분선 제목: "answer ────────"
function SectionHeading({ id, children }: { id: string; children: string }) {
  return (
    <div className="flex items-center gap-3">
      <h2 id={id} className="text-[13px] font-normal text-k-muted">
        {children}
      </h2>
      <span aria-hidden="true" className="h-px flex-1 bg-k-line" />
    </div>
  )
}
