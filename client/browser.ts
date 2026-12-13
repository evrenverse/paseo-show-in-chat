const fetchText = (url: string): Promise<string> => fetch(url).then((response) => (response.ok ? response.text() : ""));

// One answered probe per address while the app is open; a failed one is tried again by the next card, as a probe sent
// while the listener starts can lose that race.
const probes = new Map<string, Promise<string>>();

/** Whether this app reaches the daemon's listener: only an app on the daemon's computer gets its id back. */
export async function reachable(probe: string, id: string, get: (url: string) => Promise<string> = fetchText): Promise<boolean> {
  let answer = probes.get(probe);
  if (!answer) {
    answer = get(probe).catch(() => "");
    probes.set(probe, answer);
    void answer.then((text) => text || probes.delete(probe));
  }
  return (await answer) === id;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Whether this app may be on the daemon's computer at all: the desktop app, or a web app opened at a loopback address.
 * Anywhere else a probe can only fail, and Chrome would ask for local network access first.
 */
export function mayProbe(platform: "ios" | "android" | "web", desktop: boolean, hostname: string): boolean {
  return platform === "web" && (desktop || LOOPBACK.has(hostname));
}
