const fetchText = (url: string): Promise<string> => fetch(url).then((response) => (response.ok ? response.text() : ""));

// One probe per address while the app is open; a failed one stays failed, like an app on another device.
const probes = new Map<string, Promise<string>>();

/** Whether this app reaches the daemon's listener: only an app on the daemon's computer gets its id back. */
export async function reachable(probe: string, id: string, get: (url: string) => Promise<string> = fetchText): Promise<boolean> {
  let answer = probes.get(probe);
  if (!answer) {
    answer = get(probe).catch(() => "");
    probes.set(probe, answer);
  }
  return (await answer) === id;
}
