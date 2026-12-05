import { enableFetchRaceChaos } from "./chaos.js";
import { createLatestGuard, createRaceSafeFetch } from "./safe-fetch.js";

export const ReqRace = {
  enable: enableFetchRaceChaos,
  createRaceSafeFetch,
  createLatestGuard,
};

if (typeof globalThis !== "undefined") {
  (globalThis as unknown as { ReqRace?: typeof ReqRace }).ReqRace = ReqRace;
}

export default ReqRace;
export { enableFetchRaceChaos, createRaceSafeFetch, createLatestGuard };
