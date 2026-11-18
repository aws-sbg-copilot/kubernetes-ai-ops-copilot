import type { ChatResponse } from '../../api/types'
import EvidenceList from './EvidenceList'
import ToolCallList from './ToolCallList'
import TraceId from './TraceId'

// 결과 화면 하단: tool_calls → evidence → trace_id (시안 p.7~17 순서).
// status와 무관하게 모든 ChatResponse(200 분석 결과, 4xx/5xx 오류)에 쓴다.
// 오류 응답의 evidence·tool_calls도 계약상 검증된 값이므로 그대로 보존해 보여준다
// (contracts.md 「Agent 공통 오류 응답 및 상태 구분」). 오류 박스·다시 시도 버튼은 이 컴포넌트 범위 밖이다.

interface ResultDetailsProps {
  response: ChatResponse
}

export default function ResultDetails({ response }: ResultDetailsProps) {
  return (
    <div className="flex flex-col gap-5">
      <ToolCallList toolCalls={response.tool_calls} />
      <EvidenceList evidence={response.evidence} />
      <TraceId traceId={response.trace_id} />
    </div>
  )
}
