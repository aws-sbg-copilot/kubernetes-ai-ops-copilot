import type { ReactNode } from 'react'

interface AppShellProps {
  header: ReactNode
  input?: ReactNode
  footer: ReactNode
  children: ReactNode
}

export default function AppShell({ header, input, footer, children }: AppShellProps) {
  return (
    <div className="flex h-full flex-col bg-k-bg font-mono text-[14px] text-k-text-2">
      {header}
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <section aria-live="polite" aria-label="결과" className="flex-1 overflow-y-auto p-8">
          {children}
        </section>
        {input}
      </main>
      {footer}
    </div>
  )
}
