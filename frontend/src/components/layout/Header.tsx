interface HeaderProps {
  namespace: string | null
}

export default function Header({ namespace }: HeaderProps) {
  return (
    <header className="flex min-h-[46px] flex-wrap items-center justify-between gap-3 border-b border-k-line px-5 py-2">
      <div className="flex items-center gap-3">
        <span className="font-semibold text-k-green">▍kubot</span>
        <span className="text-[13px] text-k-muted">kubernetes ai ops copilot</span>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <span className="rounded border border-k-line-strong px-2 py-[3px] text-k-muted">
          namespace: <span className="text-k-text">{namespace ?? '…'}</span>
        </span>
        <span className="rounded border border-k-line-strong px-2 py-[3px] text-k-blue">
          read-only
        </span>
      </div>
    </header>
  )
}
