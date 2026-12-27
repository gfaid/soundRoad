// 음성 합성과 인식. 음성을 끄거나 쓸 수 없으면 읽는 데 걸릴 만한 시간만 기다린다.
const synth = window.speechSynthesis;
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export const speech = {
  enabled: true, rate: 1, blocked: false, token: 0, stop: null,

  // 끝까지 읽으면 true, 도중에 취소되면 false
  async say(text) {
    this.cancel();
    const token = this.token;
    for (const part of text.match(/[^.?!]+[.?!]?/g) || []) {
      if (!part.trim()) continue;
      await this.part(part.trim());
      if (token !== this.token) return false;
    }
    return true;
  },

  part(text) {
    const wait = Math.max(900, text.length * 130) / this.rate;
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); this.stop = null; resolve(); };
      const silent = () => { clearTimeout(timer); timer = setTimeout(done, wait); };
      let timer = null;
      this.stop = done;
      if (!this.enabled || !synth) return silent();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "ko-KR"; u.rate = this.rate;
      const voice = synth.getVoices().find((v) => v.lang.replace("_", "-").startsWith("ko"));
      if (voice) u.voice = voice;
      u.onend = done;
      u.onerror = (e) => {
        if (e.error === "not-allowed") this.blocked = true;
        if (e.error !== "canceled" && e.error !== "interrupted") silent();
      };
      u.onstart = () => { this.blocked = false; };
      this.utterance = u; // 일부 브라우저가 읽는 도중 객체를 지워 onend가 빠지는 것을 막는다
      timer = setTimeout(done, wait * 2.5 + 4000); // onend가 오지 않아도 멈추지 않게 한다
      synth.speak(u);
    });
  },

  cancel() {
    this.token++;
    const stop = this.stop;
    if (synth) synth.cancel();
    if (stop) stop();
  },
};

export const canListen = Boolean(Recognition);

// 한 번 듣고 글자를 돌려준다. 못 들으면 "", 권한이 없으면 오류.
export function listen() {
  return new Promise((resolve, reject) => {
    const r = new Recognition();
    let heard = "", failed = null;
    r.lang = "ko-KR"; r.interimResults = false; r.maxAlternatives = 1;
    r.onresult = (e) => { heard = e.results[0][0].transcript; };
    r.onerror = (e) => { if (!["no-speech", "aborted", "nomatch"].includes(e.error)) failed = new Error(e.error); };
    r.onend = () => (failed ? reject(failed) : resolve(heard));
    r.start();
  });
}
