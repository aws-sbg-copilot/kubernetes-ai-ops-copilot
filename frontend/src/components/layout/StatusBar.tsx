interface StatusBarProps {
  namespace: string | null;
}

export default function StatusBar({ namespace }: StatusBarProps) {
  return (
    <footer className="flex min-h-[28px] flex-wrap items-center justify-between gap-3 border-t border-k-line bg-k-surface px-4 py-1 text-[12px] text-k-muted">
      <span>
        <span className="text-k-green">[kubot]</span> ns:{namespace ?? "…"} │
        read-only │ {/* 상태는 이슈 8에서 연결한다. 지금은 idle 고정 */}
        <span className="text-k-muted">idle</span>
      </span>
    </footer>
  );
}
