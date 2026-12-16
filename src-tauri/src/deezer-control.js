(command, value, trackId, expected) => {
  const path = location.pathname.match(/^\/(?:[a-z-]+\/)?track\/(\d+)\/?$/i);
  if (location.hostname === "account.deezer.com") return { status: "login" };
  if (location.pathname === "/soon") return { status: "region" };
  if (!path || path[1] !== trackId) return { status: "unavailable" };
  const control = (id) => document.querySelector('[data-testid="' + id + '"]');
  const listen = control("track_mix-play-button");
  if (document.querySelector("#topbar-login-button"))
    return { status: "login" };
  if (!listen) return { status: "loading" };
  if (document.querySelector('[role="dialog"][aria-modal="true"]'))
    return { status: "interaction" };
  const slider = control("progress_bar");
  const position = Number(slider?.value) || 0;
  const duration = Number(slider?.max) || 0;
  const pause = control("play_button_pause");
  const play = control("play_button_play");
  if (!listen.dataset.nodeRequested && command === "start") {
    if (!listen.disabled) {
      listen.dataset.nodeRequested = "true";
      listen.click();
    }
    return { status: "loading" };
  }
  if (!slider || !duration || (!play && !pause)) return { status: "loading" };
  if (duration <= 31 && (!expected || expected > duration + 2)) {
    pause?.click();
    return { status: "excerpt" };
  }
  if (command === "pause") pause?.click();
  if (command === "play") play?.click();
  if (command === "seek") {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set;
    setter.call(slider, String(Math.min(duration, value)));
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    slider.dispatchEvent(new Event("change", { bubbles: true }));
  }
  return { status: "active", playing: !!pause, duration, position };
};
