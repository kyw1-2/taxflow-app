/** 신고 파일 상태를 못 받았을 때. 비워 두면 올리는 기능이 없는 것처럼 보인다. */
export function EfileLost({ title = "홈택스에 올리기", retry }: { title?: string; retry: () => void }) {
  return <section className="card efile" aria-label={title}>
    <h2>{title}</h2>
    <p className="alert" role="alert">신고 파일을 만들 수 있는지 확인하지 못했어요. 연결 상태를 확인해 주세요.</p>
    <button type="button" className="button weak" onClick={retry}>다시 불러오기</button>
  </section>;
}
