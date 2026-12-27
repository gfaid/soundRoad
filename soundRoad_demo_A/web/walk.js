// 모의 보행. 읽을 안내가 밀려 있으면 걸음을 멈춰, 문장 속 거리와 실제 위치가 어긋나지 않게 한다.
import { speech } from "./speech.js";

const WALK_MPS = 1.2, TICK_MS = 100;

export class Walk {
  constructor({ onMove, onSay, onState }) {
    Object.assign(this, { onMove, onSay, onState, speed: 1, state: "empty" });
  }

  load(route) {
    this.halt();
    this.route = route;
    this.rewind();
    this.set("ready");
  }

  rewind() {
    Object.assign(this, { at: 0, next: 0, queue: [], current: null, last: null, held: false });
    this.onMove(0, this.route.length_m);
  }

  set(state) { this.state = state; this.onState(state); }

  halt() {
    clearInterval(this.timer);
    this.interrupt();
  }

  // 읽던 안내는 끝까지 못 읽었으므로 다시 줄 맨 앞에 둔다
  interrupt() {
    if (this.current) { this.queue.unshift(this.current); this.current = null; }
    speech.cancel();
  }

  start() {
    if (this.state === "empty" || this.state === "walking") return;
    if (this.state === "done") this.rewind();
    this.set("walking");
    this.clock = performance.now();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.tick();
  }

  pause() {
    if (this.state !== "walking") return false;
    this.halt();
    this.set("paused");
    return true;
  }

  // 걸음을 세운 채 다른 말을 읽는다 (남은 거리, 다시 듣기 등)
  async aside(text) {
    this.interrupt();
    this.held = true;
    this.onSay(text);
    const finished = await speech.say(text);
    if (finished) this.held = false;
    return finished;
  }

  remaining() { return Math.max(0, this.route.length_m - this.at); }

  tick() {
    const now = performance.now(), dt = Math.min(now - this.clock, 1000) / 1000;
    this.clock = now;
    if (this.held) return;
    if (!this.queue.length) {
      const limit = this.current ? Math.max(this.at, this.current.target_m) : this.route.length_m;
      const upcoming = this.route.guidance[this.next]?.trigger_m ?? this.route.length_m;
      this.at = Math.min(this.at + WALK_MPS * this.speed * dt, limit, Math.max(this.at, upcoming));
      this.onMove(this.at, this.route.length_m);
    }
    const g = this.route.guidance;
    while (this.next < g.length && g[this.next].trigger_m <= this.at + 0.01) this.queue.push(g[this.next++]);
    this.queue.sort((a, b) => a.priority - b.priority || a.target_m - b.target_m);
    if (!this.current && this.queue.length) this.speak(this.queue.shift());
  }

  async speak(event) {
    this.current = this.last = event;
    this.onSay(event.text, event);
    const finished = await speech.say(event.text);
    if (!finished || this.current !== event) return;
    this.current = null;
    if (event.type === "arrive") { clearInterval(this.timer); this.set("done"); }
  }
}
