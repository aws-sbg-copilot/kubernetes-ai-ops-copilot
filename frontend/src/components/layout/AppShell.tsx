import type { ReactNode } from 'react'

interface AppShellProps {
  header: ReactNode
  input?: ReactNode
  footer: ReactNode
  children: ReactNode
}

export default function AppShell({ header, input, footer, children }: AppShellProps) {
  return (
    <div className="flex h-full flex-col overflow-hidden bg-k-bg font-mono text-[14px] text-k-text-2">
      {header}
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* 결과 영역 전체를 aria-live로 두면 긴 답변이 매번 통째로 읽힌다. 결과 알림은 App의 짧은 문구로 한다. */}
        {/* 스크롤은 이 영역에서만 생긴다(헤더·입력창·상태줄 고정).
            relative: 안쪽 sr-only(absolute) 요소가 페이지 밖으로 밀려나 바깥 스크롤을 만들지 않게 한다. */}
        <section
          aria-label="결과"
          data-scroll-root
          className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain p-8"
        >
          {children}
        </section>
        {input}
      </main>
      {footer}
    </div>
  )
}
