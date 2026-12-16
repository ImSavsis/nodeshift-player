import { endpoints } from "./core";
export const online = () => endpoints.api === "https://api.nodeshift.pw";
export function host(
  name: "cdn" | "burmaldaka" | "srcnet" | "oauth" | "cdnl" | "stream",
) {
  return online()
    ? "https://" + (name === "srcnet" ? "cdn" : name) + ".nodeshift.pw"
    : endpoints.api;
}
