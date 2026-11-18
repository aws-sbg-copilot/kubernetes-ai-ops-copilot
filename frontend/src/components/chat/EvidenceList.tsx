import { useId, useState } from 'react'
import type { Evidence, EvidenceValue } from '../../api/types'
import { EVIDENCE_VISIBLE_COUNT, isAlertValue } from '../../lib/evidence'
import SectionHeading from './SectionHeading'

// 서버가 검증한 근거(evidence)를 카드로 표시한다.
// - 응답 status와 무관하게 받은 배열을 그대로, 서버 순서대로 보여준다(5xx도 보존).
// - 모든 값은 텍스트로만 렌더한다(클러스터에서 온 비신뢰 데이터).
// - 빈 배열이면 영역(제목 포함)을 만들지 않는다.
// - EVIDENCE_VISIBLE_COUNT개까지 펼쳐 보이고, 그보다 많으면 나머지는 접어 둔다.
// - 비정상 종료 reason(OOMKilled 등)은 빨간색으로 강조한다(lib/evidence.ts).

interface EvidenceListProps {
  evidence: Evidence[]
}

export default function EvidenceList({ evidence }: EvidenceListProps) {
  const headingId = useId()
  const listId = useId()
  const [expanded, setExpanded] = useState(false)
  if (evidence.length === 0) return null

  const hiddenCount = Math.max(0, evidence.length - EVIDENCE_VISIBLE_COUNT)
  const shown = expanded ? evidence : evidence.slice(0, EVIDENCE_VISIBLE_COUNT)

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <SectionHeading id={headingId}>
        evidence ({evidence.length}) · 실제 조회 결과
      </SectionHeading>
      <ul
        id={listId}
        className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-2"
      >
        {shown.map((item, i) => (
          // 같은 내용의 근거가 반복될 수 있어 index를 key로 쓴다. 순서는 응답 단위로 고정이다.
          <li key={i} data-testid="evidence-card">
            <EvidenceCard item={item} />
          </li>
        ))}
      </ul>
      {hiddenCount > 0 && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded((v) => !v)}
          className="self-start rounded border border-k-line-strong px-3 py-1 text-[12px] text-k-muted hover:text-k-text"
        >
          {expanded ? '▴ 접기' : `▾ ${hiddenCount}개 더 보기`}
        </button>
      )}
    </section>
  )
}

function EvidenceCard({ item }: { item: Evidence }) {
  return (
    <div className="flex h-full flex-col gap-1.5 rounded border border-k-line bg-k-surface px-3 py-3">
      <div className="flex flex-wrap items-center gap-x-2 text-[12px]">
        <span className="text-k-blue">{item.tool}</span>
        <span aria-hidden="true" className="text-k-line-strong">
          │
        </span>
        <span className="break-all text-k-text">{item.resource}</span>
      </div>
      <div data-testid="evidence-field" className="text-[12px] break-all text-k-muted">
        {item.field}
      </div>
      <EvidenceValueView value={item.value} />
    </div>
  )
}

function EvidenceValueView({ value }: { value: EvidenceValue }) {
  const base = 'text-[16px] font-semibold break-all whitespace-pre-wrap'

  // null은 "관측된 값이 없음"이다. 문자열 "null"과 구분되도록 라벨을 붙인다.
  if (value === null) {
    return (
      <div data-testid="evidence-value" data-value-type="null" className={`${base} text-k-muted`}>
        <span className="italic">null</span>{' '}
        <span className="text-[12px] font-normal">· 미관측</span>
      </div>
    )
  }
  if (typeof value === 'boolean') {
    return (
      <div data-testid="evidence-value" data-value-type="boolean" className={`${base} text-k-blue`}>
        {String(value)}
      </div>
    )
  }
  if (typeof value === 'number') {
    return (
      <div data-testid="evidence-value" data-value-type="number" className={`${base} text-k-text`}>
        {String(value)}
      </div>
    )
  }
  if (value === '') {
    return (
      <div data-testid="evidence-value" data-value-type="string" className={`${base} text-k-muted`}>
        ""
      </div>
    )
  }
  const alert = isAlertValue(value)
  return (
    <div
      data-testid="evidence-value"
      data-value-type="string"
      data-alert={alert || undefined}
      className={`${base} ${alert ? 'text-k-red' : 'text-k-text'}`}
    >
      {value}
    </div>
  )
}
