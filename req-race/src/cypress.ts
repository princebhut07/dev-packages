import { enableFetchRaceChaos } from "./chaos.js";

export function registerCypressRaceCommands(): void {
  const cyGlobal = globalThis as unknown as {
    Cypress?: { Commands?: { add: (name: string, fn: (...args: unknown[]) => unknown) => void } };
    cy?: { window: () => { then: (fn: (win: Window & typeof globalThis) => unknown) => unknown } };
  };

  if (!cyGlobal.Cypress?.Commands) return;

  for (const [cmd, mode] of [
    ["raceStale", "reverse-order"],
    ["raceDoubleSubmit", "throttle-mutations"],
    ["raceOffline", "offline"],
    ["raceServerError", "error-status"],
  ] as const) {
    cyGlobal.Cypress.Commands.add(cmd, (opts?: unknown) => {
      return cyGlobal.cy!.window().then((win) =>
        enableFetchRaceChaos({
          target: win,
          mode,
          ...(typeof opts === "object" && opts ? (opts as Record<string, unknown>) : {}),
        })
      );
    });
  }
}

registerCypressRaceCommands();
