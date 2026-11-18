import { gameUrl } from '../../lib/url'

// 데모 게임 링크. 공개·비공개 모두 표시하며 새 탭으로 연다(공개 데모 시안).
// 주소는 이슈 12의 gameUrl() (로컬 /game/, 배포 /container-1/game/). 최종 링크가 정해지면 여기만 바꾼다.
// 로컬 dev 서버에는 /game/ 프록시가 없어 열면 404가 날 수 있다(README 참고).

interface GameLinkProps {
  variant: 'chip' | 'button'
}

const CLASS: Record<GameLinkProps['variant'], string> = {
  chip: 'rounded border border-k-green/60 px-2 py-[3px] text-k-green hover:border-k-green',
  button:
    'inline-flex min-h-11 items-center rounded border border-k-green px-4 font-kr text-[13px] text-k-green hover:bg-k-green/10',
}

const LABEL: Record<GameLinkProps['variant'], string> = {
  chip: 'demo game',
  button: '데모 게임 열기',
}

export default function GameLink({ variant }: GameLinkProps) {
  return (
    <a
      href={gameUrl()}
      target="_blank"
      rel="noopener noreferrer"
      data-testid={`game-link-${variant}`}
      title="데모 게임 열기 (새 탭)"
      className={`whitespace-nowrap ${CLASS[variant]}`}
    >
      <span aria-hidden="true">▶ </span>
      {LABEL[variant]}
      <span aria-hidden="true"> ↗</span>
      <span className="sr-only"> (새 탭)</span>
    </a>
  )
}
