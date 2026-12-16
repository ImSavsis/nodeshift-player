import {
  audio,
  draw,
  go,
  invoke,
  panel,
  skip,
  state as s,
  stopForProvider,
  type Track,
  broadcast,
} from "./core";
import { full } from "./media";

export type Station = {
  source: number;
  link: string;
  title: string;
  player?: RemotePlayer;
};

export function playable(track: Track) {
  return full(track) || /^(dz|sc):/.test(track.ID);
}
export function position() {
  return s.station?.player?.position ?? audio.currentTime;
}
export function duration() {
  return (
    s.station?.player?.duration ||
    (s.station?.player
      ? 0
      : Number.isFinite(audio.duration)
        ? audio.duration
        : 0) ||
    s.current?.duration ||
    0
  );
}
export function seek(seconds: number) {
  const player = s.station?.player;
  if (player) player.seek(seconds);
  else audio.currentTime = seconds;
}
export function showProvider(show = true) {
  const player = s.station?.player;
  if (!player) return;
  player.show = show;
  go("player");
}

const pollInterval = 400;
const loadLimit = 18000;
type Command = "play" | "pause" | "start" | "poll" | "volume" | "seek";
type Status =
  | "loading"
  | "active"
  | "login"
  | "region"
  | "excerpt"
  | "unavailable"
  | "interaction"
  | "ended"
  | "ready";
type Snapshot = {
  status: Status;
  position?: number;
  duration?: number;
  playing?: boolean;
  artist?: string;
  title?: string;
  art?: string;
};

export class RemotePlayer {
  show = false;
  position = 0;
  duration = 0;
  status: Status = "loading";
  private started = false;
  private time = performance.now();
  private timer = 0;
  private seekTimer = 0;
  private lastSeek = -Infinity;
  private closed = false;
  private pending = Promise.resolve();
  private track: Track;
  constructor(track: Track) {
    this.track = track;
  }

  async open(link: string) {
    await panel("track", link, [
      0,
      0,
      Math.max(800, window.innerWidth - 100),
      Math.max(500, window.innerHeight - 110),
    ]);
    if (!this.closed) void this.poll();
  }
  close() {
    this.closed = true;
    clearTimeout(this.timer);
    clearTimeout(this.seekTimer);
  }
  reset() {
    this.started = false;
    this.status = "loading";
    this.time = performance.now();
  }
  private command(command: Command, value = 0) {
    this.pending = this.pending
      .then(async () => {
        if (this.closed) return;
        const response: Snapshot | null = await invoke("music_control", {
          command,
          value,
          track: this.track.ID,
          expected: this.track.duration || 0,
        });
        if (!this.closed && (command === "poll" || command === "start"))
          this.update(response);
      })
      .catch(() => {
        if (!this.closed) this.update(null);
      });
    return this.pending;
  }
  private async poll() {
    await this.command(this.started ? "poll" : "start", audio.volume);
    if (!this.closed)
      this.timer = window.setTimeout(
        () => void this.poll(),
        this.status === "active" || this.show ? pollInterval : 1000,
      );
  }
  private update(snapshot: Snapshot | null) {
    const before = this.status,
      wasPlaying = s.playing;
    const {
      status,
      position: next,
      duration: length,
      playing,
    } = snapshot || { status: "loading" };
    this.status = status;
    if (status === "active" || status === "ready") this.started = true;
    if (status === "login" || status === "region") this.started = false;
    if (
      (status === "loading" || status === "ready") &&
      performance.now() - this.time > loadLimit
    )
      this.status = "interaction";
    if (status === "active" && Number.isFinite(length) && length! > 0) {
      this.duration = length!;
      if (!this.track.duration) this.track.duration = this.duration;
    }
    if (
      snapshot &&
      this.track.ID.startsWith("sc:") &&
      snapshot.title &&
      typeof snapshot.title === "string"
    ) {
      const artist =
        typeof snapshot.artist === "string"
          ? snapshot.artist.slice(0, 125)
          : this.track.Artist;
      const title = snapshot.title.slice(0, 160);
      if (this.track.Title !== title || this.track.Artist !== artist) {
        this.track.Artist = artist;
        this.track.Title = title;
        if (
          typeof snapshot.art === "string" &&
          /^https:\/\/i\d+\.sndcdn\.com\//.test(snapshot.art)
        )
          this.track.art = snapshot.art.replace(
            /-large\.(jpg|png)/,
            "-t500x500.$1",
          );
        broadcast();
      }
    }
    const elapsed = this.position;
    if (Number.isFinite(next) && performance.now() - this.lastSeek > 800)
      this.position = next!;
    if (
      status === "ended" ||
      (this.duration > 0 &&
        elapsed >= this.duration - 1.6 &&
        wasPlaying &&
        !playing &&
        status === "active" &&
        performance.now() - this.lastSeek > 1300)
    ) {
      if (this.status !== "ended") this.status = "ended";
      if (before !== "ended") {
        s.playing = false;
        if (s.repeat) {
          this.seek(0);
          this.toggle();
        } else if (s.queue.length > 1) skip();
        else draw();
      }
      return;
    }
    s.playing = !!playing && this.status === "active";
    if (this.show && s.playing && !wasPlaying) this.show = false;
    if (
      wasPlaying !== s.playing ||
      before !== this.status ||
      this.position !== elapsed
    )
      draw();
  }
  toggle() {
    if (
      ["login", "region", "unavailable", "interaction", "excerpt"].includes(
        this.status,
      )
    )
      return showProvider();
    if (this.status === "ended") this.seek(0);
    this.started = true;
    void this.command(s.playing ? "pause" : "play");
  }
  seek(seconds: number) {
    this.position = seconds;
    this.lastSeek = performance.now();
    clearTimeout(this.seekTimer);
    this.seekTimer = window.setTimeout(
      () => void this.command("seek", seconds),
      75,
    );
    draw();
  }
  volume(level: number) {
    void this.command("volume", level);
  }
}

export function playOnline(
  track: Track,
  link: string,
  source: number,
  queue: Track[],
  keepPage: boolean,
) {
  stopForProvider();
  audio.removeAttribute("src");
  audio.load();
  s.embed = "";
  s.playing = false;
  s.current = { ...track, link };
  s.queue = [
    s.current,
    ...queue.filter((v) => v.ID !== track.ID && playable(v)),
  ];
  const player = new RemotePlayer(s.current);
  s.station = {
    source,
    link,
    title: track.Artist + " — " + track.Title,
    player,
  };
  if (keepPage) draw();
  else go("player");
  void player.open(link);
}
