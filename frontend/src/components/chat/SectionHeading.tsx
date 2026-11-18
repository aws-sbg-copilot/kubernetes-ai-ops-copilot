import type { ReactNode } from 'react'

// 결과 화면 섹션 제목: "answer ────────" 처럼 회색 제목 뒤에 구분선이 이어진다.
interface SectionHeadingProps {
  id: string
  children: ReactNode
}

export default function SectionHeading({ id, children }: SectionHeadingProps) {
  return (
    <div className="flex items-center gap-3">
      <h2 id={id} className="text-[13px] font-normal text-k-muted">
        {children}
      </h2>
      <span aria-hidden="true" className="h-px flex-1 bg-k-line" />
    </div>
  )
}
