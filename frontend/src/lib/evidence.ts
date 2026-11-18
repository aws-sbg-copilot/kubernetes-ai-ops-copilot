// evidence 카드 표시 규칙. 컴포넌트와 테스트가 같은 값을 쓰도록 분리했다.

// 처음에 펼쳐 보이는 카드 수. 이보다 많으면(4개부터) 나머지는 접어 둔다.
export const EVIDENCE_VISIBLE_COUNT = 3

// 값이 아래 Kubernetes 컨테이너 비정상 종료·대기 reason과 정확히 같으면 빨간색으로 강조한다(시안 p.7).
// 색만 바꿀 뿐 값·순서는 그대로이며, 이 목록 밖의 값(BackOff, Warning, Unknown 등)은 강조하지 않는다.
const ALERT_VALUES: ReadonlySet<string> = new Set([
  'OOMKilled',
  'CrashLoopBackOff',
  'ImagePullBackOff',
  'ErrImagePull',
  'CreateContainerConfigError',
])

export function isAlertValue(value: string): boolean {
  return ALERT_VALUES.has(value)
}
