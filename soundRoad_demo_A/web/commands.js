// 말이나 글자를 명령으로 바꾼다. 알아듣지 못하면 null.
export function parseCommand(text, confirming = false) {
  const t = text.replace(/[\s.,!?~]/g, "");
  if (confirming) {
    if (/^(아니|아뇨|취소)/.test(t)) return { type: "no" };
    if (/^(네|예|응|맞아|맞습니다|그래)/.test(t) && !/번째|경로/.test(t)) return { type: "yes" };
  }
  const n = [/첫번째|첫째|1번|일번/, /두번째|둘째|2번|이번/, /세번째|셋째|3번|삼번/].findIndex((r) => r.test(t));
  if (n >= 0) return { type: "route", id: n + 1 };
  if (/남은거리|얼마나남/.test(t)) return { type: "left" };
  if (/다시/.test(t)) return { type: "again" };
  if (/멈춰|멈추|정지|그만/.test(t)) return { type: "pause" };
  if (/출발|시작|계속/.test(t)) return { type: "start" };
  return null;
}
